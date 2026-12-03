import { z } from "zod";
import { shippingAddress } from "./customer-shipping.ts";
import { orderDraft } from "./purchasing-order-drafts.ts";

const uuid = z.uuid().toLowerCase();
const date = z.iso.date().refine((value) => !value.startsWith("0000-"));
const physicalQuantity = z.int().min(0).max(2_147_483_647);
const decimalQuantity = z.string().regex(/^\d{1,12}(?:\.\d{1,6})?$/);
const shipTo = shippingAddress.refine((value) =>
  Object.values(value).every((field) => !field.includes("\0")),
);

export const issuePurchaseOrderInput = z.strictObject({
  requestId: uuid,
  shipTo,
  promisedDeliveryOn: date.optional(),
});
export const purchaseOrderStatus = z.enum(["open", "partial", "completed"]);
export const purchaseOrderQuery = z.strictObject({
  draftId: uuid.optional(),
  supplierId: uuid.optional(),
  articleId: uuid.optional(),
  status: purchaseOrderStatus.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(25),
});
export const purchaseOrderSummary = z.strictObject({
  id: uuid,
  draftId: uuid,
  number: z.int().positive(),
  supplierId: uuid,
  supplierName: z.string(),
  status: purchaseOrderStatus,
  currency: orderDraft.shape.currency,
  issuedAt: z.iso.datetime(),
  promisedDeliveryOn: date.nullable(),
});
const purchaseOrderLine = orderDraft.shape.lines.element.extend({
  draftLineId: uuid,
  receivedQuantity: decimalQuantity,
  remainingQuantity: decimalQuantity,
  orderedBaseQuantity: physicalQuantity.min(1),
  receivedBaseQuantity: physicalQuantity,
  remainingBaseQuantity: physicalQuantity,
});
export const purchaseOrder = purchaseOrderSummary.extend({
  shipTo,
  priceOn: orderDraft.shape.priceOn,
  requestedDeliveryOn: orderDraft.shape.requestedDeliveryOn,
  contentLanguage: orderDraft.shape.contentLanguage,
  paymentTerm: orderDraft.shape.paymentTerm,
  lines: z.array(purchaseOrderLine).min(1).max(20),
});
export const purchaseOrderPage = z.strictObject({
  items: z.array(purchaseOrderSummary),
  total: z.int().nonnegative(),
  page: z.int().positive(),
  pageSize: z.int().positive(),
});
export type IssuePurchaseOrder = z.output<typeof issuePurchaseOrderInput>;
export type PurchaseOrder = z.output<typeof purchaseOrder>;
export type PurchaseOrderPage = z.output<typeof purchaseOrderPage>;
export type PurchaseOrderQuery = z.output<typeof purchaseOrderQuery>;
