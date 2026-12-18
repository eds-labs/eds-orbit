import { z } from "zod";
import {
  effectivePriceQuery,
  purchasePriceUnit,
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
  referenceUnitCode: unitCode.optional(),
  dropshipCountry: dropshippingCountry.optional(),
});

export const comparisonFailure = z.enum([
  "no_current_price",
  "currency_incompatible",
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
  referenceUnitNet: decimal.optional(),
  sourceVersion: sourcePrice.shape.sourceVersion.optional(),
  priceList: z
    .strictObject({
      editionId: uuid,
      code: z.string(),
      name: z.string(),
      revision: z.int().positive(),
    })
    .optional(),
  validFrom: effectivePriceQuery.shape.asOf,
  validUntil: effectivePriceQuery.shape.asOf.optional(),
  appliedTierMinimum: sourcePrice.shape.appliedTierMinimum,
  appliedDiscountBasisPoints: sourcePrice.shape.appliedDiscountBasisPoints,
  appliedDiscountMinimum: sourcePrice.shape.appliedDiscountMinimum,
});

const orderOption = z.strictObject({
  unitCode,
  minimumOrderQuantity: purchaseQuantity.optional(),
  orderMultiple: purchaseQuantity.optional(),
  unavailable: comparisonFailure.optional(),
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
  referenceUnitCode: unitCode.optional(),
  referenceUnits: z.array(purchasePriceUnit).optional(),
  preferredSourceId: uuid.nullable().optional(),
  cheapestSourceId: uuid.nullable().optional(),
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
      preferred: z.boolean().optional(),
      supplierLabel: z.string().nullable().optional(),
      leadTimeDays: z.int().nonnegative().nullable().optional(),
      packagingUnitCode: unitCode.nullable().optional(),
      otherCurrencies: z.array(effectivePriceQuery.shape.currency).optional(),
      options: z.array(orderOption).optional(),
      dropshippingApproval: dropshippingApprovalReference.optional(),
      quote: quote.nullable(),
      unavailable: z.array(comparisonFailure),
      stock,
    }),
  ),
});

export type PriceComparisonQuery = z.output<typeof priceComparisonQuery>;
export type PriceComparisonView = z.output<typeof priceComparisonView>;
