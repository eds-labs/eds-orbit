import { z } from "zod";
import { salesPriceCurrency, salesPriceDay } from "./sales-pricing.ts";

export const articleSalesPriceColumns = [
  "saleNet", "saleGross", "retailNet", "floorNet", "priceStatus", "priceSource",
  "selectedListNet",
] as const;
export const articlePurchasePriceColumns = [
  "purchasePreferredNet", "purchaseLastNet", "purchaseAverageNet",
] as const;
export const articleCalculationPriceColumns = [
  "calculationCostNet", "grossProfitNet", "marginPercent", "contributionNet",
] as const;
export const articlePriceColumns = [
  ...articleSalesPriceColumns,
  ...articlePurchasePriceColumns,
  ...articleCalculationPriceColumns,
] as const;
export type ArticlePriceColumn = (typeof articlePriceColumns)[number];
const priceColumn = z.enum(articlePriceColumns);

export const articlePriceQuery = {
  pricingColumns: z.string().max(400).transform((value) => value.split(","))
    .pipe(z.array(priceColumn).min(1).max(articlePriceColumns.length))
    .refine((columns) => new Set(columns).size === columns.length).optional(),
  priceOn: salesPriceDay.optional(),
  priceCurrency: salesPriceCurrency.optional(),
  priceListId: z.uuid().toLowerCase().optional(),
  priceTaxBasisPoints: z.string().regex(/^\d{1,5}$/).transform(Number)
    .pipe(z.int().min(0).max(10_000)).optional(),
};

export const articlePriceStatus = z.enum([
  "resolved", "unresolved", "conflict", "not_available", "approval_required",
]);
const amount = z.string().regex(/^-?\d+(?:\.\d{1,6})?$/).nullable().optional();
export const articlePriceCells = z.strictObject({
  saleNet: amount,
  saleGross: amount,
  retailNet: amount,
  floorNet: amount,
  priceStatus: articlePriceStatus.optional(),
  priceSource: z.enum(["standard", "list", "derived"]).nullable().optional(),
  selectedListNet: amount,
  purchasePreferredNet: amount,
  purchaseLastNet: amount,
  purchaseAverageNet: amount,
  calculationCostNet: amount,
  grossProfitNet: amount,
  marginPercent: amount,
  contributionNet: amount,
});
export const articlePagePricing = z.strictObject({
  on: salesPriceDay,
  currency: salesPriceCurrency,
  listStatus: z.enum(["not_selected", "missing", "archived", "unavailable", "available"]).optional(),
});

export type ArticlePriceCells = z.infer<typeof articlePriceCells>;
export type ArticlePagePricing = z.infer<typeof articlePagePricing>;
