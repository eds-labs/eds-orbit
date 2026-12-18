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
  discountPercent,
  roundPrice,
  type Fraction,
} from "./pricing-arithmetic.ts";
import {
  MAX_PRICING_DRAFT_DERIVATION_DEPTH,
  findPricingDraftsBySubject,
  validatePricingDraftValue,
} from "./pricing-draft-store.ts";
import { fixedPriceAmount, pickFixedPrice } from "./pricing-resolver.ts";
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
type Derivation = DerivationInput["value"];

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

function addFixed([numerator, denominator]: Fraction, net: bigint): Fraction {
  return [numerator + net * denominator, denominator];
}

function adjust(price: Fraction, { adjustment }: Derivation): Fraction {
  if (adjustment.type === "percent")
    return discountPercent(price, -adjustment.basisPoints);
  const net = adjustment.net.startsWith("-")
    ? -decimalToMicros(adjustment.net.slice(1))
    : decimalToMicros(adjustment.net);
  return addFixed(price, net);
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

  const revisions: Result["revisions"] = [];
  const adjustments: Derivation[] = [];
  const visited = new Set<string>();
  let listId = value.listId;
  let currency: Result["currency"] | undefined;

  for (let depth = 0; depth <= MAX_PRICING_DRAFT_DERIVATION_DEPTH; depth += 1) {
    if (visited.has(listId)) throw conflict("SALES_PRICING_DRAFT_CYCLE");
    visited.add(listId);

    const list = await listAt(tx, s, listId, on);
    if (!list) throw unavailable("SALES_PRICING_DRAFT_LIST_UNAVAILABLE");
    currency ??= list.currency;
    if (list.currency !== currency)
      throw unavailable("SALES_PRICE_CURRENCY_MISMATCH");
    revisions.push({ id: list.id, version: list.version });

    const fixedOptions = await loadFixedListPrices(tx, s, list, articleId, on);
    const fixed = pickFixedPrice(fixedOptions, article, unit);
    if (fixed === "conflict") throw conflict("PRICE_RULE_CONFLICT");
    if (fixed) {
      revisions.push({ id: fixed.rule.id, version: fixed.rule.version });
      let { net } = fixedPriceAmount(fixed, decimalQuantity(quantity));
      for (const step of adjustments.reverse()) {
        net = adjust(net, step);
        if (net[0] <= 0n)
          throw unavailable("SALES_PRICING_DRAFT_PRICE_OUT_OF_RANGE");
      }
      return result(
        net,
        currency,
        unitCode,
        depth === 0 ? "fixed" : "derived",
        revisions,
      );
    }

    const candidates =
      depth === 0
        ? []
        : (
            await findPricingDraftsBySubject(tx, s, "derivation", listId)
          ).filter(
            ({ value: row }) => row.kind === "derivation" && active(row, on),
          );
    if (candidates.length > 1) throw conflict("SALES_PRICING_DRAFT_CONFLICT");
    const revision = candidates[0];
    const formula = depth === 0 ? value : revision?.value;
    if (formula?.kind !== "derivation" || !active(formula, on))
      throw unavailable(
        fixedOptions.length
          ? "SALES_PRICE_UNIT_NOT_AVAILABLE"
          : "PRICE_NOT_CONFIGURED",
      );
    if (revision)
      revisions.push({ id: revision.id, version: revision.version });
    adjustments.push(formula);
    listId = formula.referenceListId;
  }
  throw conflict("SALES_PRICING_DRAFT_CHAIN_LIMIT");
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
  const reduced =
    discount.type === "percent"
      ? discountPercent(base, discount.basisPoints)
      : addFixed(base, -decimalToMicros(discount.net));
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
