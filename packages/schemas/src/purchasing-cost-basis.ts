import { z } from "zod";
import {
  comparisonFailure,
  priceComparisonView,
} from "./purchasing-comparison.ts";
import {
  effectivePriceQuery,
  purchaseQuantity,
  sourcePrice,
  uuid,
} from "./purchasing.ts";

const currency = effectivePriceQuery.shape.currency;
const unitCode = effectivePriceQuery.shape.unitCode;
const date = effectivePriceQuery.shape.asOf;
const net = z.string().regex(/^\d+(?:\.\d{1,6})?$/);
const version = z.int().min(0).max(2_147_483_647);
const reason = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine((value) => !value.includes("\0"));
const unavailable = z.strictObject({
  status: z.literal("unavailable"),
  reason: z.enum([
    "no_history",
    "incompatible_unit",
    "currency_mismatch",
    "incomplete_history",
    "history_limit",
    "no_manual_cost",
    "missing_order_amounts",
  ]),
});
const available = z.strictObject({ status: z.literal("available"), net });

export const purchaseCostBasisQuery = z.strictObject({
  currency,
  unitCode: unitCode.optional(),
  asOf: date,
  quantity: purchaseQuantity.optional(),
});

export const purchaseManualCostInput = z.strictObject({
  requestId: uuid,
  expectedVersion: version,
  currency,
  unitCode,
  effectiveOn: date,
  net: sourcePrice.shape.net.nullable(),
  reason,
});

export const purchaseManualCostRevision = z.strictObject({
  revisionId: uuid,
  articleId: uuid,
  currency,
  unitCode,
  effectiveOn: date,
  version,
  net: net.nullable(),
  reason,
  recordedAt: z.iso.datetime(),
  recordedBy: z.string(),
});

export const purchaseManualCostHistoryQuery = z.strictObject({
  currency,
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export const purchaseManualCostHistory = z.strictObject({
  page: z.int().positive(),
  pageSize: z.int().positive(),
  total: z.int().nonnegative(),
  items: z.array(purchaseManualCostRevision),
});

const landed = z.discriminatedUnion("status", [
  available.extend({
    additionalNet: net,
    freightNet: net,
    minimumNet: net,
    dropshipNet: net,
    orderLineFreightNet: net,
    orderLineMinimumNet: net,
  }),
  unavailable,
]);

const currentSource = z.strictObject({
  sourceId: uuid,
  supplierId: uuid,
  supplierName: z.string(),
});
const currentCost = z.discriminatedUnion("status", [
  available.extend({
    provenance: currentSource.extend({
      quote: priceComparisonView.shape.items.element.shape.quote.unwrap(),
    }),
  }),
  z.strictObject({
    status: z.literal("unavailable"),
    reason: z.enum([
      "no_preferred_source",
      "no_comparable_source",
      "no_eligible_price",
    ]),
    provenance: currentSource.optional(),
    conditions: z.array(comparisonFailure).optional(),
  }),
]);

export const purchaseCostBasis = z.strictObject({
  articleId: uuid,
  currency,
  unitCode,
  asOf: date,
  quantity: purchaseQuantity.optional(),
  preferred: currentCost.optional(),
  cheapest: currentCost.optional(),
  lastActual: z.discriminatedUnion("status", [
    available.extend({
      provenance: z.strictObject({
        sourceId: uuid,
        priceId: uuid,
        receiptId: uuid,
        receiptLineId: uuid,
        orderId: uuid,
        occurredAt: z.iso.datetime(),
        retainedBaseQuantity: net,
      }),
      landed,
    }),
    unavailable,
  ]),
  weightedAverage: z.discriminatedUnion("status", [
    available.extend({
      provenance: z.strictObject({
        from: date,
        through: date,
        eventCount: z.int().positive(),
        baseQuantity: net,
      }),
    }),
    unavailable,
  ]),
  manual: z.discriminatedUnion("status", [
    available.extend({ provenance: purchaseManualCostRevision }),
    unavailable,
  ]),
  manualVersion: version,
  canWriteManual: z.boolean(),
});

export type PurchaseCostBasis = z.output<typeof purchaseCostBasis>;
export type PurchaseCostBasisQuery = z.output<typeof purchaseCostBasisQuery>;
export type PurchaseManualCostInput = z.output<typeof purchaseManualCostInput>;
export type PurchaseManualCostHistoryQuery = z.output<
  typeof purchaseManualCostHistoryQuery
>;
