import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesPositiveDecimal,
  salesPriceCurrency,
  salesPriceDay,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import {
  salesPricingDraftDerivation,
  salesPricingDraftDiscount,
  salesPricingDraftMatrix,
} from "../../../../../packages/schemas/src/sales-pricing-drafts.ts";
import { DomainError } from "../../shared.ts";
import { CURRENCY_DECIMALS } from "../finance/contract.ts";
import { salesPricingArticles } from "../inventory/contract.ts";
import {
  decimalQuantity,
  roundPrice,
  type Fraction,
} from "./pricing-arithmetic.ts";
import {
  MAX_PRICING_DRAFT_DERIVATION_DEPTH,
  findPricingDraftsBySubject,
  validatePricingDraftValue,
} from "./pricing-draft-store.ts";
import {
  applyPricingDiscount,
  pickFixedPrice,
  resolveListPrice,
  type ListFormula,
  type ListPriceCandidates,
} from "./pricing-resolver.ts";
import { listAt, loadFixedListPrices } from "./pricing-store.ts";

const common = {
  draftId: z.uuid().toLowerCase().optional(),
  on: salesPriceDay,
  unitCode: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/),
};
export const pricingDraftPreviewInput = z.union([
  z.strictObject({
    ...common,
    value: salesPricingDraftDerivation,
    articleId: z.uuid().toLowerCase(),
    quantity: salesPositiveDecimal,
  }),
  z.strictObject({
    ...common,
    value: salesPricingDraftMatrix,
    currency: salesPriceCurrency,
    baseNet: salesPositiveDecimal,
    baseCombinable: z.boolean(),
    individualDiscount: salesPricingDraftDiscount.optional(),
  }),
]);

export const pricingDraftPreviewResult = z.strictObject({
  net: salesPositiveDecimal,
  currency: salesPriceCurrency,
  unitCode: common.unitCode,
  source: z.enum([
    "fixed",
    "derived",
    "matrix",
    "individual",
    "non-combinable",
  ]),
  revisions: z.array(
    z.strictObject({ id: z.uuid(), version: z.int().positive() }),
  ),
});

type Input = z.output<typeof pricingDraftPreviewInput>;
type DerivationInput = Extract<Input, { articleId: string }>;
type MatrixInput = Extract<Input, { baseNet: string }>;
type Result = z.output<typeof pricingDraftPreviewResult>;

const active = (
  rule: { validFrom: string; validUntil: string | null },
  on: string,
) =>
  rule.validFrom <= on && (rule.validUntil === null || on <= rule.validUntil);
const unavailable = (code: string) => new DomainError(code, 422);
const conflict = (code: string) => new DomainError(code, 409);

function result(
  exact: Fraction,
  currency: Result["currency"],
  unitCode: string,
  source: Result["source"],
  revisions: Result["revisions"],
): Result {
  const decimals = CURRENCY_DECIMALS[currency];
  const net = formatMicros(roundPrice(exact, decimals), decimals);
  if (!salesPositiveDecimal.safeParse(net).success)
    throw unavailable("SALES_PRICING_DRAFT_PRICE_OUT_OF_RANGE");
  return { net, currency, unitCode, source, revisions };
}

async function derive(
  tx: DbTx,
  s: Scope,
  { value, articleId, on, unitCode, quantity }: DerivationInput,
) {
  const [article] = await salesPricingArticles(tx, s, [{ articleId }]);
  if (!article) throw new DomainError("NOT_FOUND", 404);
  const unit = article.units.find(({ code }) => code === unitCode);
  if (!unit) throw unavailable("SALES_PRICE_UNIT_NOT_AVAILABLE");

  const candidates = new Map<string, ListPriceCandidates>();
  let listId = value.listId;
  let currency: Result["currency"] | undefined;
  for (let depth = 0; depth <= MAX_PRICING_DRAFT_DERIVATION_DEPTH; depth += 1) {
    if (candidates.has(listId)) break;
    const list = await listAt(tx, s, listId, on);
    if (!list) break;
    currency ??= list.currency;
    const fixedOptions =
      list.currency === currency
        ? await loadFixedListPrices(tx, s, list, articleId, on)
        : [];
    const fixed = pickFixedPrice(fixedOptions, article, unit);
    let formulas: ListFormula[] = [];
    if (!fixed && list.currency === currency) {
      formulas =
        depth === 0
          ? active(value, on)
            ? [{ value }]
            : []
          : (
              await findPricingDraftsBySubject(tx, s, "derivation", listId)
            ).flatMap((record) =>
              record.value.kind === "derivation" && active(record.value, on)
                ? [
                    {
                      value: record.value,
                      revision: { id: record.id, version: record.version },
                    },
                  ]
                : [],
            );
    }
    candidates.set(listId, {
      list,
      fixed,
      formulas,
      hasRules: fixedOptions.length > 0,
    });
    if (formulas.length !== 1) break;
    listId = formulas[0]!.value.referenceListId;
  }
  if (!currency) throw unavailable("SALES_PRICING_DRAFT_LIST_UNAVAILABLE");
  const resolved = resolveListPrice(
    value.listId,
    decimalQuantity(quantity),
    currency,
    candidates,
  );
  if (resolved.status === "conflict") throw conflict(resolved.reason);
  if (resolved.status !== "resolved") throw unavailable(resolved.reason);
  const revisions = resolved.steps.flatMap(({ list, formula }) => [
    { id: list.id, version: list.version },
    ...(formula.revision ? [formula.revision] : []),
  ]);
  revisions.push(
    { id: resolved.leaf.id, version: resolved.leaf.version },
    { id: resolved.fixed.rule.id, version: resolved.fixed.rule.version },
  );
  return result(
    resolved.net,
    currency,
    unitCode,
    resolved.steps.length ? "derived" : "fixed",
    revisions,
  );
}

function matrix({
  value,
  currency,
  unitCode,
  on,
  baseNet,
  baseCombinable,
  individualDiscount,
}: MatrixInput) {
  if (value.currency !== currency)
    throw unavailable("SALES_PRICE_CURRENCY_MISMATCH");
  if (value.unitCode !== unitCode)
    throw unavailable("SALES_PRICE_UNIT_NOT_AVAILABLE");
  if (!active(value, on))
    throw unavailable("SALES_PRICING_DRAFT_NOT_EFFECTIVE");
  const base: Fraction = [decimalToMicros(baseNet), 1n];
  if (!baseCombinable)
    return result(base, currency, unitCode, "non-combinable", []);
  const discount = individualDiscount ?? value.discount;
  const reduced = applyPricingDiscount(base, discount);
  return result(
    reduced,
    currency,
    unitCode,
    individualDiscount ? "individual" : "matrix",
    [],
  );
}

export async function previewPricingDraft(tx: DbTx, s: Scope, input: Input) {
  await validatePricingDraftValue(tx, s, input.value, input.draftId);
  return "articleId" in input ? derive(tx, s, input) : matrix(input);
}
