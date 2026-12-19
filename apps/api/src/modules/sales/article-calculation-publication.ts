import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ArticleCalculationInput } from "../../../../../packages/schemas/src/sales-article-calculation.ts";
import type {
  ArticleCalculationPublicationDraft,
  ArticleCalculationPublicationInput,
  ArticleCalculationPublicationReview,
} from "../../../../../packages/schemas/src/sales-article-calculation-publication.ts";
import {
  salesPositiveDecimal,
  type SalesPriceRuleInput,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { CURRENCY_DECIMALS } from "../finance/contract.ts";
import {
  authorizeCalculation,
  previewArticleCalculation,
  readArticleCalculationCost,
} from "./article-calculation.ts";
import {
  projectArticleMargin,
  readArticleMarginPolicy,
  type MarginRevision,
} from "./article-margin-policy.ts";
import { CONDITIONS_READ, CONDITIONS_WRITE } from "./permissions.ts";
import {
  decimalQuantity,
  discountPercent,
  roundPrice,
} from "./pricing-arithmetic.ts";
import { projectPriceQuote, quoteSalePrices } from "./price-quote.ts";
import { fixedPriceAmount } from "./pricing-resolver.ts";
import { listAt, previewPriceRule, publishPriceRule } from "./pricing-store.ts";

type Price = Extract<SalesPriceRuleInput["value"], { kind: "price" }>;
type Term = ArticleCalculationPublicationReview["terms"][number];
type NativePreview = Awaited<ReturnType<typeof previewPriceRule>>;

async function calculationProof(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: ArticleCalculationInput,
  lockedPolicy?: MarginRevision | null,
) {
  const preview = await previewArticleCalculation(tx, scope, articleId, input);
  const policy =
    lockedPolicy === undefined
      ? await readArticleMarginPolicy(tx, scope, articleId, input.currency)
      : lockedPolicy;
  if (!policy) return { preview, policy, exact: null };
  const cost =
    policy.mode !== "off"
      ? await readArticleCalculationCost(tx, scope, articleId, {
          ...input,
          unit: preview.context.unit,
          costBasis: policy.costBasis,
        })
      : null;
  const proposed = preview.proposal;
  const amount = input.strategy
    ? proposed && "net" in proposed
      ? proposed.net
      : null
    : preview.sale.net;
  return {
    policy,
    exact: cost?.exact ?? null,
    preview: {
      ...preview,
      marginPolicy: projectArticleMargin(policy, amount, cost?.exact ?? null),
      fingerprint: hash({
        preview: preview.fingerprint,
        policy,
        cost: cost?.cost ?? null,
        exact: cost?.exact?.map(String) ?? null,
      }),
    },
  };
}

export async function reviewArticleCalculation(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: ArticleCalculationInput,
) {
  return (await calculationProof(tx, scope, articleId, input)).preview;
}

function publicationTarget(
  scope: Scope,
  articleId: string,
  { calculation, rule }: ArticleCalculationPublicationDraft,
) {
  const conditions = rule.scope === "customer" || rule.scope === "group";
  if (conditions) {
    authorize(scope, CONDITIONS_READ);
    authorize(scope, CONDITIONS_WRITE);
  }
  if (
    !calculation.strategy ||
    (rule.scope !== "list" && !conditions) ||
    rule.articleId !== articleId ||
    rule.archived ||
    rule.value.kind !== "price" ||
    rule.currency !== calculation.currency ||
    rule.validFrom !== calculation.on ||
    rule.value.channelId !== calculation.channelId
  )
    throw new DomainError("SALES_CALCULATION_PRICE_CONTEXT_MISMATCH", 422);
  return { conditions, value: rule.value };
}

function quantityCases(
  rule: SalesPriceRuleInput,
  value: Price,
  quantity: string,
) {
  const discounts = value.combinable ? (value.quantityDiscounts ?? []) : [];
  const thresholds = new Map(
    [...(value.tiers ?? []), ...discounts].map(({ minimum }) => [
      decimalToMicros(minimum),
      minimum,
    ]),
  );
  const decimals = CURRENCY_DECIMALS[rule.currency];
  return [
    { kind: "base" as const, quantity, net: value.net },
    ...[...thresholds.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([quantityMicros, minimum]) => {
        const fixed = fixedPriceAmount(
          { value, ratio: [1n, 1n] },
          decimalQuantity(minimum),
        );
        const discount = discounts.findLast(
          ({ minimum }) => decimalToMicros(minimum) <= quantityMicros,
        );
        const net = discount
          ? discountPercent(fixed.net, discount.basisPoints)
          : fixed.net;
        return {
          kind: "breakpoint" as const,
          quantity: minimum,
          net: formatMicros(roundPrice(net, decimals), decimals),
        };
      }),
  ];
}

async function preparePublication(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: ArticleCalculationPublicationDraft,
  native: NativePreview,
  value: Price,
  lockedPolicy?: MarginRevision | null,
): Promise<ArticleCalculationPublicationReview> {
  const { calculation, rule } = input;
  const { preview, policy, exact } = await calculationProof(
    tx,
    scope,
    articleId,
    calculation,
    lockedPolicy,
  );
  if (
    input.calculationFingerprint &&
    preview.fingerprint !== input.calculationFingerprint
  )
    throw new DomainError("SALES_CALCULATION_VERSION_CONFLICT", 409);
  const { proposal } = preview;
  const matches =
    proposal &&
    "net" in proposal &&
    rule.unitCode === preview.context.unit &&
    decimalToMicros(proposal.net) === decimalToMicros(value.net);

  const samples = quantityCases(rule, value, calculation.quantity);
  const valid = samples.filter(
    ({ net }) => salesPositiveDecimal.safeParse(net).success,
  );
  const nativeQuotes = await quoteSalePrices(
    tx,
    scope,
    valid.map(({ quantity, net }) => ({
      articleId,
      unit: preview.context.unit,
      currency: rule.currency,
      on: rule.validFrom,
      channelId: calculation.channelId,
      quantity,
      manualUnitNet: net,
    })),
  );
  const list = rule.listId
    ? await listAt(tx, scope, rule.listId, rule.validFrom)
    : null;
  let index = 0;
  const terms: Term[] = samples.map((sample) => {
    if (!salesPositiveDecimal.safeParse(sample.net).success)
      return {
        ...sample,
        status: "blocked",
        reason: "NON_POSITIVE_SALE_PRICE",
      };
    const quote = projectPriceQuote(nativeQuotes[index++]!, false);
    if (sample.kind === "base" && !matches)
      return {
        ...sample,
        status: "blocked",
        reason: "SALES_CALCULATION_PRICE_NOT_APPROVED",
      };
    if (sample.kind === "base" && proposal?.status === "blocked")
      return { ...sample, status: "blocked", reason: proposal.reason };
    if (quote.status !== "resolved")
      return { ...sample, status: "blocked", reason: quote.reason };
    const margin = projectArticleMargin(policy, quote.unitNet, exact);
    if (margin?.mode === "block" && margin.outcome !== "pass")
      return {
        ...sample,
        status: "blocked",
        reason: "SALES_MARGIN_PUBLICATION_BLOCKED",
      };
    if (margin?.mode === "warn" && margin.outcome !== "pass")
      return {
        ...sample,
        status: "warning",
        reason: "SALES_MARGIN_WARNING_CONFIRMATION_REQUIRED",
      };
    return { ...sample, status: "ready" };
  });
  const outcome = terms.some(({ status }) => status === "blocked")
    ? "blocked"
    : terms.some(({ status }) => status === "warning")
      ? "warning"
      : "ready";
  return {
    outcome,
    terms,
    fingerprint: hash({
      policy: "orbit-article-price-publication-v1",
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      actorId: scope.userId,
      input,
      preview: preview.fingerprint,
      sourceRule: native.before?.id ?? null,
      unit: native.unit,
      listRevision: list?.id ?? null,
      quotes: nativeQuotes.map((quote) => quote.fingerprint ?? null),
      terms,
    }),
  };
}

export async function previewArticlePricePublication(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: ArticleCalculationPublicationDraft,
) {
  await authorizeCalculation(tx, scope);
  const { conditions, value } = publicationTarget(scope, articleId, input);
  const native = await previewPriceRule(tx, scope, input.rule, conditions);
  return preparePublication(tx, scope, articleId, input, native, value);
}

export async function publishArticleCalculation(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: ArticleCalculationPublicationInput,
) {
  await authorizeCalculation(tx, scope);
  const { fingerprint, reason, acceptWarning, ...draft } = input;
  const { conditions, value } = publicationTarget(scope, articleId, draft);
  return publishPriceRule(tx, scope, draft.rule, conditions, {
    command: { ...input, actorId: scope.userId },
    async revalidate(policy, native) {
      const current = await preparePublication(
        tx,
        scope,
        articleId,
        draft,
        native,
        value,
        policy,
      );
      if (current.fingerprint !== fingerprint)
        throw new DomainError("SALES_CALCULATION_VERSION_CONFLICT", 409);
      if (current.outcome === "blocked")
        throw new DomainError(
          current.terms.find(({ status }) => status === "blocked")?.reason ??
            "SALES_CALCULATION_PRICE_NOT_APPROVED",
          409,
        );
      if (current.outcome === "warning" && !acceptWarning)
        throw new DomainError(
          "SALES_MARGIN_WARNING_CONFIRMATION_REQUIRED",
          409,
        );
    },
    async recorded(revision) {
      await audit(
        tx,
        scope,
        "sales.article_calculation.confirmed",
        revision.id,
        {
          fingerprint,
          reason,
          warningAcknowledged: acceptWarning === true,
        },
      );
    },
  });
}
