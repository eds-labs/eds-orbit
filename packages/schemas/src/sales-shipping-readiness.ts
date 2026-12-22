import { z } from "zod";
import { salesQuantityValue } from "./sales-line.ts";

const uuid = z.uuid().toLowerCase();
const version = z.int().min(0).max(2_147_483_647);
const readinessToken = z.string().regex(/^[0-9a-f]{64}$/u);

export const salesShippingReadinessPolicyView = z.strictObject({
  policyVersion: version,
  partialDeliveryAllowed: z.boolean(),
});

export const salesShippingReadinessPolicyInput = z.strictObject({
  expectedPolicyVersion: version,
  partialDeliveryAllowed: z.boolean(),
});

export const salesShippingReadinessReason = z.enum([
  "ORDER_NOT_RELEASED",
  "ORDER_CLOSED",
  "NOT_WAREHOUSE_SHIPMENT",
  "NO_OPEN_PHYSICAL_LINES",
  "PICK_IN_PROGRESS",
  "NO_RESERVATIONS",
  "PARTIAL_DELIVERY_DISABLED",
  "SHIPPING_ADDRESS_REQUIRED",
  "SHIPPING_ADDRESS_MISMATCH",
  "SHIPPING_METHOD_REQUIRED",
  "SHIPPING_METHOD_UNAVAILABLE",
  "INVENTORY_UNAVAILABLE",
  "RESERVATION_UNAVAILABLE",
  "PAYMENT_REQUIRED",
  "PAYMENT_REVISION_CHANGED",
  "PAYMENT_CHECK_UNAVAILABLE",
  "TRANSPORT_CONTEXT_REQUIRED",
  "PRODUCT_RESTRICTED",
  "SHIPPING_TAX_REVIEW_REQUIRED",
  "SHIPMENT_REVIEW_REQUIRED",
]);

export const salesShippingReadinessView = salesShippingReadinessPolicyView.extend({
  orderId: uuid,
  orderReference: z.string(),
  orderVersion: version.positive(),
  orderRevision: version.positive().optional(),
  state: z.enum(["ready", "blocked", "picking", "not_applicable"]),
  reasons: z.array(salesShippingReadinessReason).max(20)
    .describe("Reasons for an order blocked from shipping, picking already in progress, or excluded positions in a ready partial shipment."),
  lines: z.array(z.strictObject({
    lineId: uuid,
    unit: z.string().optional(),
    outstanding: salesQuantityValue,
    reserved: salesQuantityValue,
    ready: salesQuantityValue.describe("Quantity included in the dispatch selection."),
  })).max(100),
  readinessToken: readinessToken.optional(),
});

export const salesShippingReadinessQueueQuery = z.strictObject({
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  cursor: uuid.optional(),
  includeBlocked: z.union([z.boolean(), z.enum(["true", "false"])])
    .default(false).transform((value) => value === true || value === "true"),
});

export const salesShippingReadinessQueueView = z.strictObject({
  items: z.array(salesShippingReadinessView).max(50),
  nextCursor: uuid.nullable(),
});

export const salesShippingReadinessPickInput = z.strictObject({
  requestId: uuid,
  readinessToken,
});

export type SalesShippingReadiness = z.output<typeof salesShippingReadinessView>;
export type SalesShippingReadinessReason = z.output<typeof salesShippingReadinessReason>;
export type SalesShippingReadinessPolicy = z.output<typeof salesShippingReadinessPolicyView>;
export type SalesShippingReadinessQueue = z.output<typeof salesShippingReadinessQueueView>;
