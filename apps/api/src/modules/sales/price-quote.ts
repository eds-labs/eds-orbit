import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesPositiveDecimal,
  salesPriceCurrency,
  salesPriceDay,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError, hash } from "../../shared.ts";
import {
  salesPricingArticles,
  salesPricingStockArticles,
  type PricingArticle,
} from "../inventory/contract.ts";
import { requireModule } from "./gate.ts";
import { READ } from "./permissions.ts";
import {
  hasPricingPolicy,
  loadPricingCandidateBatch,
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
): Promise<SalePriceQuote[]> {
  if (!raw.length) return [];
  if (raw.length > 50) throw new DomainError("PRICING_BATCH_TOO_LARGE", 422);
  await access(tx, s);
  const inputs = raw.map((entry) => internalInput.parse(entry));
  let articles: (PricingArticle | null)[];
  let stockArticles = new Map<string, string>();
  try {
    articles = await salesPricingArticles(tx, s, inputs);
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
    if (!(error instanceof DomainError) || ![403, 404].includes(error.status))
      throw error;
    articles = inputs.map(() => null);
  }

  const available = inputs.flatMap((input, index) => {
    const article = articles[index];
    return article
      ? [{ input: { ...input, articleId: article.id }, index }]
      : [];
  });
  const candidates = await loadPricingCandidateBatch(
    tx,
    s,
    available.map(({ input }) => input),
  );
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
        const key = id && `${id}:${input.currency}`;
        let lookup = key ? policies.get(key) : undefined;
        if (key && id && !lookup) {
          lookup = hasPricingPolicy(tx, s, id, input.currency);
          policies.set(key, lookup);
        }
        return {
          status: "not_available",
          managed: Boolean(await lookup),
          reason: "ARTICLE_UNAVAILABLE",
        };
      }
      const result = resolvePrice({ ...byIndex.get(index)!, article }, input);
      if (result.status !== "resolved") return result;
      const fingerprint = hash({
        projectId: s.projectId,
        workspaceId: s.workspaceId,
        itemId: input.itemId ?? null,
        partnerId: input.partnerId ?? null,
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
): z.infer<typeof publicPriceQuote> {
  if (result.status !== "resolved")
    return { status: result.status, reason: result.reason };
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
    source: result.snapshot.source,
  };
}
