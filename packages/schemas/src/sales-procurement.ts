import { z } from "zod";
import { effectivePriceQuery, purchaseQuantity } from "./purchasing.ts";
import { purchaseOrderStatus } from "./purchasing-orders.ts";
import { salesDeliveryDestination } from "./sales-delivery-assistant.ts";
import { salesQuantityValue } from "./sales-line.ts";

const uuid = z.uuid().toLowerCase();
const approvalHash = z.string().regex(/^[0-9a-f]{64}$/u);
const unitCode = effectivePriceQuery.shape.unitCode;

export const salesProcurementReference = z.strictObject({
  lineId: uuid,
  draftId: uuid,
  orderId: uuid.nullable(),
  number: z.int().positive().nullable(),
  supplierName: z.string(),
  quantity: purchaseQuantity,
  unitCode,
  status: z.union([z.literal("draft"), purchaseOrderStatus]),
});

export const salesProcurementReason = z.enum([
  "eligible",
  "not_stock_position",
  "set_requires_review",
  "warehouse_stock_available",
  "stock_unavailable",
  "no_demand",
  "order_closed",
  "direct_fulfillment",
  "already_referenced",
]);

export const salesProcurementView = z.strictObject({
  purchasing: z.enum(["unavailable", "none", "read", "write"]),
  canWrite: z.boolean(),
  lines: z.array(
    z.strictObject({
      lineId: uuid,
      label: z.string(),
      need: salesQuantityValue,
      unit: z.string().nullable(),
      reason: salesProcurementReason,
      reference: salesProcurementReference.nullable(),
    }),
  ),
});

export const salesProcurementOptionsView = z.strictObject({
  lineId: uuid,
  quantity: salesQuantityValue,
  unit: z.string(),
  warehouse: z.string(),
  destination: salesDeliveryDestination.nullable(),
  options: z.array(
    z.strictObject({
      approvalHash,
      sourceId: uuid,
      supplierName: z.string(),
      quantity: purchaseQuantity,
      unitCode,
      currency: effectivePriceQuery.shape.currency,
      unitNet: z.string(),
    }),
  ),
});

export const salesProcurementRequest = z.strictObject({
  requestId: uuid,
  approvalHash,
  sourceId: uuid,
  unitCode,
});

export const salesProcurementParams = z.object({
  projectId: uuid,
  id: uuid,
  lineId: uuid,
});

export type SalesProcurementReference = z.output<
  typeof salesProcurementReference
>;
export type SalesProcurementView = z.output<typeof salesProcurementView>;
export type SalesProcurementReason = z.output<typeof salesProcurementReason>;
export type SalesProcurementOptions = z.output<
  typeof salesProcurementOptionsView
>;
export type SalesProcurementRequest = z.output<typeof salesProcurementRequest>;
