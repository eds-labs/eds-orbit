import { z } from "zod";
import { shippingAddress } from "./customer-shipping.ts";
import { purchaseDeliverySchedule } from "./purchasing-delivery-days.ts";
import { orderDraft } from "./purchasing-order-drafts.ts";
import { purchaseOrderAmounts } from "./purchasing-order-minimum.ts";
import { purchaseOrderAgreement } from "./purchasing-supplier-agreement.ts";

const uuid = z.uuid().toLowerCase();
const date = z.iso.date().refine((value) => !value.startsWith("0000-"));
const physicalQuantity = z.int().min(0).max(2_147_483_647);
const decimalQuantity = z.string().regex(/^\d{1,12}(?:\.\d{1,6})?$/);
const shipTo = shippingAddress.refine((value) =>
  Object.values(value).every((field) => !field.includes("\0")),
);

export const issuePurchaseOrderInput = z.strictObject({
  requestId: uuid,
  expectedSupplierVersion: z.int().positive().max(2_147_483_647).optional(),
  agreementRevisionId: uuid.optional(),
  shipTo,
  planningWarehouseId: uuid.optional(),
  promisedDeliveryOn: date.optional(),
  confirmOffSchedule: z.literal(true).optional(),
});
export const cancelPurchaseOrderInput = z.strictObject({
  requestId: uuid,
  reason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((value) => !value.includes("\0")),
});
export const purchaseOrderStatus = z.enum([
  "open",
  "partial",
  "completed",
  "cancelled",
]);
export const purchaseOrderColumn = z.enum([
  "number",
  "supplierName",
  "status",
  "issuedAt",
  "promisedDeliveryOn",
  "currency",
]);
const orderSearch = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine((value) => !value.includes("\0"));
export const purchaseOrderQuery = z
  .strictObject({
    draftId: uuid.optional(),
    supplierId: uuid.optional(),
    supplierQuery: orderSearch.optional(),
    articleId: uuid.optional(),
    articleQuery: orderSearch.optional(),
    status: purchaseOrderStatus.optional(),
    issuedFrom: date.optional(),
    issuedTo: date.optional(),
    hasOutstanding: z.enum(["yes", "no"]).optional(),
    sort: purchaseOrderColumn.default("number"),
    direction: z.enum(["asc", "desc"]).default("desc"),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(25),
  })
  .refine(
    ({ issuedFrom, issuedTo }) =>
      !issuedFrom || !issuedTo || issuedFrom <= issuedTo,
    {
      path: ["issuedTo"],
      message: "The end date must be on or after the start date",
    },
  );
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
  cancelledQuantity: decimalQuantity,
  orderedBaseQuantity: physicalQuantity.min(1),
  receivedBaseQuantity: physicalQuantity,
  remainingBaseQuantity: physicalQuantity,
  cancelledBaseQuantity: physicalQuantity,
});
export const purchaseOrder = purchaseOrderSummary.extend({
  shipTo,
  planningWarehouseId: uuid.optional(),
  commercialAmounts: purchaseOrderAmounts.optional(),
  deliverySchedule: purchaseDeliverySchedule.optional(),
  agreement: purchaseOrderAgreement.optional(),
  priceOn: orderDraft.shape.priceOn,
  requestedDeliveryOn: orderDraft.shape.requestedDeliveryOn,
  contentLanguage: orderDraft.shape.contentLanguage,
  paymentTerm: orderDraft.shape.paymentTerm,
  paymentMethod: orderDraft.shape.paymentMethod,
  supplierDocument: orderDraft.shape.supplierDocument,
  deliveryTerm: orderDraft.shape.deliveryTerm,
  cancellation: z
    .strictObject({
      id: uuid,
      requestId: uuid,
      reason: z.string(),
      cancelledAt: z.iso.datetime(),
    })
    .nullable(),
  lines: z.array(purchaseOrderLine).min(1).max(20),
});
export const purchaseOrderPage = z.strictObject({
  items: z.array(purchaseOrderSummary),
  total: z.int().nonnegative(),
  page: z.int().positive(),
  pageSize: z.int().positive(),
});
export type CancelPurchaseOrder = z.output<typeof cancelPurchaseOrderInput>;
export type IssuePurchaseOrder = z.output<typeof issuePurchaseOrderInput>;
export type PurchaseOrder = z.output<typeof purchaseOrder>;
export type PurchaseOrderPage = z.output<typeof purchaseOrderPage>;
export type PurchaseOrderQuery = z.output<typeof purchaseOrderQuery>;
