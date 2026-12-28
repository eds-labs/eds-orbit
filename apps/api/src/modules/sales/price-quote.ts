import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesPositiveDecimal,
  salesPriceCurrency,
  salesPriceDay,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import { salesVariantDecisionEvidence } from "../../../../../packages/schemas/src/sales-variant-pricing.ts";
import {
  assertCommerceApiResource, COMMERCE_PRICING_READ, requireApiScope, type ApiPrincipal,
} from "../../platform/api-keys/keys.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError, hash } from "../../shared.ts";
import {
  commercePricingArticles,
  salesPricingArticles,
  salesPricingStockArticles,
  type PricingArticle,
} from "../inventory/contract.ts";
import { requireModule } from "./gate.ts";
import { READ } from "./permissions.ts";
import { assertSalesPriceChannels } from "./pricing-channel.ts";
import { loadPublishedPricing } from "./pricing-publication-store.ts";
import { loadVariantPricePolicies } from "./variant-price-policy.ts";
import {
  hasPricingPolicy,
  loadPricingCandidateBatch,
  listAt,
} from "./pricing-store.ts";
import {
  resolvePrice,
  type QuoteProblem,
  type ResolvedPrice,
} from "./pricing-resolver.ts";

const uuid = z.uuid().toLowerCase();
export const priceQuoteFields = z.strictObject({
  articleId: uuid.optional(),
  itemId: uuid.optional(),
  partnerId: uuid.optional(),
  channelId: uuid.optional(),
  unit: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/)
    .optional(),
  quantity: salesPositiveDecimal,
  currency: salesPriceCurrency,
  on: salesPriceDay,
  manualTaxBasisPoints: z.int().min(0).max(10_000).optional(),
});
export const priceQuoteInput = priceQuoteFields.refine(
  (value) => value.articleId || value.itemId,
  { message: "An article or stock position is required" },
);

const internalInput = priceQuoteInput.safeExtend({
  listId: uuid.optional(),
  groupId: uuid.optional(),
  manualUnitNet: z
    .string()
    .max(507)
    .regex(/^\d+(?:\.\d{1,6})?$/)
    .optional(),
  useNativeUnit: z.boolean().optional(),
});

export type SalePriceInput = {
  articleId?: string;
  itemId?: string;
  partnerId?: string;
  channelId?: string;
  listId?: string;
  groupId?: string;
  unit?: string;
  quantity: string;
  currency: string;
  on: string;
  manualTaxBasisPoints?: number;
  manualUnitNet?: string;
  useNativeUnit?: boolean;
};

export type SalePriceQuote =
  | (ResolvedPrice & { fingerprint: string })
  | (QuoteProblem & {
      fingerprint?: string;
      candidate?: ResolvedPrice & { fingerprint: string };
    });

async function access(tx: DbTx, s: Scope) {
  await requireModule(tx, s);
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "sales"), READ);
}

export async function quoteSalePrices(
  tx: DbTx,
  s: Scope,
  raw: readonly SalePriceInput[],
  options?: { checkUnavailablePolicy?: boolean },
): Promise<SalePriceQuote[]> {
  if (!raw.length) return [];
  if (raw.length > 50) throw new DomainError("PRICING_BATCH_TOO_LARGE", 422);
  await access(tx, s);
  return resolveQuoteBatch(tx, s, raw, options?.checkUnavailablePolicy !== false);
}

export const commercePriceQuoteInput = priceQuoteFields.pick({
  articleId: true, channelId: true, currency: true, on: true, quantity: true, unit: true,
}).safeExtend({ articleId: uuid, listId: uuid.optional() });

/** Anonymous retail context bound to the owner-granted API key and authorized channel. */
export async function quoteCommercePrice(
  tx: DbTx,
  principal: ApiPrincipal,
  raw: z.input<typeof commercePriceQuoteInput>,
) {
  requireApiScope(principal, COMMERCE_PRICING_READ);
  await requireModule(tx, principal.scope);
  const input = commercePriceQuoteInput.parse(raw);
  await assertCommerceApiResource(tx, principal, {
    channelId: input.channelId, resourceId: input.articleId, capability: "pricing.read",
  });
  const { salesPriceListIds, salesChannelIds } = principal.resourceFilter;
  if (input.channelId
    ? !salesChannelIds?.includes(input.channelId)
    : salesChannelIds !== undefined)
    throw new DomainError("SALES_PRICE_CHANNEL_UNAVAILABLE", 404);
  if (input.listId && !salesPriceListIds?.includes(input.listId)) {
    const list = await listAt(tx, principal.scope, input.listId, input.on);
    if (!list?.standard || list.currency !== input.currency)
      throw new DomainError("SALES_PRICE_LIST_NOT_AVAILABLE", 404);
  }
  const [quote] = await resolveQuoteBatch(tx, principal.scope, [input], false, principal);
  return quote!;
}

async function resolveQuoteBatch(
  tx: DbTx,
  s: Scope,
  raw: readonly SalePriceInput[],
  checkUnavailablePolicy: boolean,
  principal?: ApiPrincipal,
): Promise<SalePriceQuote[]> {
  const inputs = raw.map((entry) => internalInput.parse(entry));
  await assertSalesPriceChannels(
    tx, s,
    [...new Set(inputs.flatMap(({ channelId }) => channelId ? [channelId] : []))],
    principal ? { kind: "machine", principal } : undefined,
  );
  const published = await loadPublishedPricing(tx, s, inputs.every(({ partnerId }) => !partnerId) ? "derivation" : undefined);
  const formulas = published.flatMap(({ value }) => value.kind === "derivation" ? [value] : []);
  let articles: (PricingArticle | null)[];
  let stockArticles = new Map<string, string>();
  try {
    articles = principal
      ? await commercePricingArticles(tx, principal, inputs.map(({ articleId }) => articleId!))
      : await salesPricingArticles(tx, s, inputs);
    const unavailableItemIds = inputs.flatMap(({ itemId }, index) =>
      itemId && !articles[index] ? [itemId] : [],
    );
    if (unavailableItemIds.length)
      stockArticles = await salesPricingStockArticles(
        tx,
        s,
        unavailableItemIds,
      );
  } catch (error) {
    if (principal || !(error instanceof DomainError) || ![403, 404].includes(error.status))
      throw error;
    articles = inputs.map(() => null);
  }

  const available = inputs.flatMap((input, index) => {
    const article = articles[index];
    return article
      ? [{
          input: { ...input, articleId: article.id, variantGroupId: article.variantGroup?.id },
          index,
        }]
      : [];
  });
  const [candidates, variantPolicies] = await Promise.all([
    loadPricingCandidateBatch(tx, s, available.map(({ input }) => input), formulas),
    loadVariantPricePolicies(tx, s, available.flatMap(({ input, index }) => input.variantGroupId
      ? [{
          articleId: input.articleId, variantGroupId: input.variantGroupId,
          currency: input.currency, on: input.on, position: index,
        }]
      : [],
    )),
  ]);
  const byIndex = new Map(
    available.map(({ index }, position) => [index, candidates[position]!]),
  );
  const policies = new Map<string, ReturnType<typeof hasPricingPolicy>>();
  return Promise.all(
    inputs.map(async (input, index): Promise<SalePriceQuote> => {
      const article = articles[index];
      if (!article) {
        // Only the native commit uses this boolean. Public consumers receive a
        // generic unavailable response regardless of private configurations.
        const id = input.itemId
          ? (stockArticles.get(input.itemId) ?? input.articleId)
          : input.articleId;
        const key = checkUnavailablePolicy && id && `${id}:${input.currency}:${input.channelId ?? ""}`;
        let lookup = key ? policies.get(key) : undefined;
        if (key && id && !lookup) {
          lookup = hasPricingPolicy(tx, s, id, input.currency, input.channelId);
          policies.set(key, lookup);
        }
        return {
          status: "not_available",
          managed: Boolean(await lookup),
          reason: "ARTICLE_UNAVAILABLE",
        };
      }
      const result = resolvePrice({
        ...byIndex.get(index)!, article, published,
        variantPolicies: variantPolicies.get(index) ?? [],
      }, input);
      if (result.status !== "resolved") return result;
      const fingerprint = hash({
        projectId: s.projectId,
        workspaceId: s.workspaceId,
        itemId: input.itemId ?? null,
        partnerId: input.partnerId ?? null,
        ...(input.groupId && { groupId: input.groupId }),
        snapshot: result.snapshot,
      });
      if (result.belowFloor)
        return {
          status: "approval_required",
          managed: true,
          reason: "PRICE_APPROVAL_REQUIRED",
          fingerprint,
          candidate: { ...result, fingerprint },
        };
      return { ...result, fingerprint };
    }),
  );
}

export async function quoteSalePrice(
  tx: DbTx,
  s: Scope,
  input: SalePriceInput,
): Promise<SalePriceQuote> {
  const [quote] = await quoteSalePrices(tx, s, [input]);
  return quote!;
}

const quoteRevision = z.strictObject({ id: uuid, version: z.int().positive() });
const publicPriceQuoteEvidence = z.strictObject({
  policy: z.enum(["orbit-sales-pricing-v1", "orbit-sales-pricing-v2"]),
  rule: quoteRevision.nullable(),
  list: quoteRevision.nullable(),
  assignment: quoteRevision.nullable(),
  discount: quoteRevision.nullable(),
  floor: quoteRevision.nullable(),
  tier: z.string().nullable(),
  exactBasis: z.array(z.string()).length(2),
  exactFinal: z.array(z.string()).length(2),
  channelId: uuid.optional(),
  variant: salesVariantDecisionEvidence.optional(),
  derivation: z.array(z.strictObject({ listId: uuid, list: quoteRevision, formula: quoteRevision })).optional(),
  matrix: z.strictObject({ rule: quoteRevision, customerMembership: quoteRevision, articleMembership: quoteRevision }).optional(),
  quantityDiscount: z.strictObject({ minimum: z.string(), basisPoints: z.int() }).nullable(),
  stacked: z.literal(true).optional(),
});

export const publicPriceQuote = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("resolved"),
    fingerprint: z.string(),
    unit: z.string(),
    unitNet: z.string(),
    unitGross: z.string().nullable(),
    lineNet: z.string(),
    lineTax: z.string().nullable(),
    lineGross: z.string().nullable(),
    taxBasisPoints: z.number().nullable(),
    source: z.enum(["price_book", "manual"]),
    referenceNet: z.strictObject({ unit: z.string(), net: z.string() }).optional(),
    retailNet: z.strictObject({ net: z.string(), source: quoteRevision }).optional(),
    validity: z.strictObject({ validFrom: salesPriceDay, validUntil: salesPriceDay.nullable() }).optional(),
    evidence: publicPriceQuoteEvidence.optional(),
  }),
  z.strictObject({
    status: z.enum([
      "unresolved",
      "conflict",
      "not_available",
      "approval_required",
    ]),
    reason: z.string(),
  }),
]);

export function projectPriceQuote(
  result: SalePriceQuote,
  includeEvidence = false,
): z.infer<typeof publicPriceQuote> {
  if (result.status !== "resolved")
    return { status: result.status, reason: publicPriceProblem(result.reason, includeEvidence) };
  const snapshot = result.snapshot;
  const evidence = includeEvidence ? publicPriceQuoteEvidence.parse({
    policy: snapshot.policy,
    rule: snapshot.rule,
    list: snapshot.list,
    assignment: snapshot.assignment,
    discount: snapshot.discount,
    floor: snapshot.floor,
    tier: snapshot.tier,
    exactBasis: snapshot.exactBasis,
    exactFinal: snapshot.exactFinal,
    quantityDiscount: snapshot.quantityDiscount,
    ...("channelId" in snapshot && { channelId: snapshot.channelId }),
    ...("variant" in snapshot && { variant: snapshot.variant }),
    ...("derivation" in snapshot && { derivation: snapshot.derivation }),
    ...("matrix" in snapshot && { matrix: snapshot.matrix }),
    ...("stacked" in snapshot && { stacked: snapshot.stacked }),
  }) : undefined;
  return {
    status: result.status,
    fingerprint: result.fingerprint,
    unit: result.snapshot.unit.code,
    unitNet: result.unitNet,
    unitGross: result.unitGross,
    lineNet: result.snapshot.lineNet!,
    lineTax: result.snapshot.lineTax,
    lineGross: result.snapshot.lineGross,
    taxBasisPoints: result.taxBasisPoints,
    source: snapshot.source,
    ...(result.referenceNet && { referenceNet: result.referenceNet }),
    ...(includeEvidence && result.validity && { validity: result.validity }),
    ...(includeEvidence && result.retailNet && { retailNet: result.retailNet }),
    ...(evidence && { evidence }),
  };
}

export function publicPriceProblem(reason: string, mayReadConditions: boolean) {
  if (!mayReadConditions && /(?:MATRIX|DISCOUNT_MEMBERSHIP)/.test(reason))
    return "PRICE_RULE_CONFLICT";
  return reason;
}
