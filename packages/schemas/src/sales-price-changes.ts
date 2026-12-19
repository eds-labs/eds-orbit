import { z } from "zod";
import {
  salesPriceCurrency, salesPriceDay, salesPriceDecimal, salesPositiveDecimal,
  salesPriceListInput, salesPriceRuleInput, salesPriceRuleQuery,
} from "./sales-pricing.ts";
import { marginCostBasis } from "./sales-article-prices.ts";
import { articleCalculationInput } from "./sales-article-calculation.ts";
import { priceChangeLimit } from "./price-changes.ts";

const uuid = z.uuid().toLowerCase();
const unit = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/);
const bps = z.int().min(-9_999).max(100_000);
const tier = z.strictObject({ minimum: salesPositiveDecimal, net: salesPositiveDecimal });
const discount = z.strictObject({ minimum: salesPositiveDecimal, basisPoints: z.int().min(1).max(9_999) });
const amount = z.strictObject({ kind: z.literal("absolute"), net: salesPositiveDecimal });
const percent = z.strictObject({ kind: z.literal("percent"), basisPoints: bps });
const adjustment = z.strictObject({ kind: z.literal("adjustment"), net: z.string().regex(/^-?\d{1,10}(?:\.\d{1,6})?$/) });
const target = z.strictObject({
  kind: z.literal("target"),
  strategy: z.enum(["targetMargin", "markup"]),
  basisPoints: z.int().min(0).max(100_000),
  quantity: salesPositiveDecimal,
  costBasis: marginCostBasis,
  rounding: articleCalculationInput.shape.rounding,
  on: salesPriceDay.optional(),
  additionalSetCostNet: salesPriceDecimal.optional(),
}).refine(({ strategy, basisPoints }) => strategy !== "targetMargin" || basisPoints < 10_000, { path: ["basisPoints"] });
const rounded = z.strictObject({ kind: z.literal("round"), rounding: articleCalculationInput.shape.rounding });
const validity = z.strictObject({ kind: z.literal("validity"), validFrom: salesPriceDay, validUntil: salesPriceDay.nullable() });
const terms = z.strictObject({
  kind: z.literal("terms"), tiers: z.array(tier).max(20).optional(), quantityDiscounts: z.array(discount).max(20).optional(),
});
const assign = z.strictObject({
  kind: z.literal("assign"), listId: uuid.optional(), groupId: uuid.optional(), customerId: uuid.optional(),
  exclusive: z.boolean().optional(),
});
export const salesBulkOperation = z.discriminatedUnion("kind", [
  amount, percent, adjustment, target, rounded, validity, terms, assign,
  z.strictObject({ kind: z.literal("archive") }),
  z.strictObject({ kind: z.literal("restore"), version: z.int().min(1).max(2_147_483_647).optional() }),
]);
export const salesBulkSelection = z.union([
  z.strictObject({ ruleIds: z.array(uuid).min(1).max(priceChangeLimit) }),
  z.strictObject({ query: salesPriceRuleQuery }),
]);
export const salesBulkScope = z.enum(["rules", "conditions"]);
export const salesPriceChangeInput = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("bulk"), scope: salesBulkScope, selection: salesBulkSelection,
    operation: salesBulkOperation, on: salesPriceDay.optional(),
  }),
  z.strictObject({
    kind: z.literal("override"), articleId: uuid, listId: uuid, unit, currency: salesPriceCurrency,
    on: salesPriceDay, quantity: salesPositiveDecimal,
    operation: z.discriminatedUnion("kind", [amount, percent, adjustment, target, rounded]),
  }),
  z.strictObject({ kind: z.literal("csv"), document: z.string().min(1).max(262_144) }),
]);

const savedRuleChange = z.strictObject({
  kind: z.literal("rule"), change: salesPriceRuleInput, selectionRuleId: uuid.optional(),
  calc: articleCalculationInput.optional(),
  reference: z.strictObject({ listId: uuid, fingerprint: z.string(), quantity: salesPositiveDecimal }).optional(),
  csv: z.strictObject({ sku: z.string(), listCode: z.string() }).optional(),
});
export const savedSalesChange = z.discriminatedUnion("kind", [
  savedRuleChange,
  z.strictObject({ kind: z.literal("list"), change: salesPriceListInput }),
  z.strictObject({
    kind: z.literal("listWithRules"), change: salesPriceListInput,
    rules: z.array(z.strictObject({ row: z.int().positive(), command: savedRuleChange })).min(1).max(49),
  }),
]);
export const salesPriceChangeExport = z.strictObject({
  scope: salesBulkScope,
  selection: salesBulkSelection.optional(),
  listIds: z.array(uuid).max(priceChangeLimit).optional(),
}).refine((value) => Boolean(value.selection || value.listIds?.length));

export type SalesBulkOperation = z.output<typeof salesBulkOperation>;
export type SalesBulkSelection = z.output<typeof salesBulkSelection>;
export type SavedSalesChange = z.output<typeof savedSalesChange>;
