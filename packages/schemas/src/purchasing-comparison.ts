import { z } from "zod";
import {
  effectivePriceQuery,
  purchaseQuantity,
  sourcePrice,
  sourceQuery,
  uuid,
} from "./purchasing.ts";

import {
  dropshippingApprovalReference,
  dropshippingCountry,
} from "./purchasing-dropshipping.ts";

const unitCode = effectivePriceQuery.shape.unitCode;
const decimal = z.string().regex(/^\d+(?:\.\d{1,12})?$/);

export const priceComparisonQuery = sourceQuery.extend({
  quantity: purchaseQuantity,
  currency: effectivePriceQuery.shape.currency,
  asOf: effectivePriceQuery.shape.asOf,
  dropshipCountry: dropshippingCountry.optional(),
});

export const comparisonFailure = z.enum([
  "no_current_price",
  "unit_incompatible",
  "quantity_unrepresentable",
  "minimum_order_quantity",
  "order_multiple",
]);

const quote = z.strictObject({
  priceId: uuid,
  unitCode,
  orderQuantity: purchaseQuantity,
  unitNet: decimal,
  totalNet: decimal,
  validFrom: effectivePriceQuery.shape.asOf,
  validUntil: effectivePriceQuery.shape.asOf.optional(),
  appliedTierMinimum: sourcePrice.shape.appliedTierMinimum,
  appliedDiscountBasisPoints: sourcePrice.shape.appliedDiscountBasisPoints,
  appliedDiscountMinimum: sourcePrice.shape.appliedDiscountMinimum,
});

const observation = z.strictObject({
  observedAt: z.iso.datetime(),
  quantity: decimal,
  unitCode,
});

const stock = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("missing") }),
  observation.extend({ status: z.literal("stale") }),
  observation.extend({
    status: z.literal("fresh"),
    coverage: z.enum(["sufficient", "insufficient", "unknown"]),
  }),
]);

export const priceComparisonView = z.strictObject({
  baseUnitCode: unitCode,
  quantity: purchaseQuantity,
  currency: effectivePriceQuery.shape.currency,
  asOf: effectivePriceQuery.shape.asOf,
  dropshipCountry: dropshippingCountry.optional(),
  stockCheckedAt: z.iso.datetime(),
  page: z.int().positive(),
  pageSize: z.int().positive(),
  total: z.int().nonnegative(),
  items: z.array(
    z.strictObject({
      sourceId: uuid,
      supplierId: uuid,
      supplierName: z.string(),
      supplierSku: z.string(),
      dropshippingApproval: dropshippingApprovalReference.optional(),
      quote: quote.nullable(),
      unavailable: z.array(comparisonFailure),
      stock,
    }),
  ),
});

export type PriceComparisonQuery = z.output<typeof priceComparisonQuery>;
export type PriceComparisonView = z.output<typeof priceComparisonView>;
