import { z } from "zod";
import { purchaseReceiptQuantity } from "./purchasing-receipts.ts";

const uuid = z.uuid().toLowerCase();
const stockAmount = z.int().min(0).max(2_147_483_647);
const amount = z.string().regex(/^\d{1,12}(?:\.\d{1,6})?$/);
const supplierReference = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((value) => !value.includes("\0"));

export const approvePurchaseReplacement = z.strictObject({
  requestId: uuid,
  returnLineId: uuid,
  quantity: purchaseReceiptQuantity,
  supplierReference: supplierReference.optional(),
});

export const recordPurchaseReplacementReceipt = z.strictObject({
  requestId: uuid,
  stockPositionId: uuid,
  quantity: purchaseReceiptQuantity,
});

export const purchaseReplacement = z.strictObject({
  id: uuid,
  orderId: uuid,
  requestId: uuid,
  returnLineId: uuid,
  orderLineId: uuid,
  articleId: uuid,
  unitCode: z.string(),
  supplierReference: supplierReference.nullable(),
  approvedAt: z.iso.datetime(),
  status: z.enum(["open", "partial", "completed"]),
  approvedQuantity: purchaseReceiptQuantity,
  approvedBaseQuantity: stockAmount.min(1),
  receivedQuantity: amount,
  receivedBaseQuantity: stockAmount,
  remainingQuantity: amount,
  remainingBaseQuantity: stockAmount,
});

export const purchaseReplacementAvailability = z.strictObject({
  quantity: amount,
  stockQuantity: stockAmount,
});

export const purchaseReplacementReceipt = z.strictObject({
  id: uuid,
  movementId: uuid,
  orderId: uuid,
  replacementId: uuid,
  requestId: uuid,
  stockPositionId: uuid,
  quantity: purchaseReceiptQuantity,
  stockQuantity: stockAmount.min(1),
  receivedAt: z.iso.datetime(),
});

export const purchaseReplacementQuery = z.strictObject({
  returnLineId: uuid.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

const pageFields = {
  total: z.int().nonnegative(),
  page: z.int().positive(),
  pageSize: z.int().positive(),
};

export const purchaseReplacementPage = z.strictObject({
  items: z.array(purchaseReplacement),
  ...pageFields,
});

export const purchaseReplacementReceiptPage = z.strictObject({
  items: z.array(purchaseReplacementReceipt),
  ...pageFields,
});

export type ApprovePurchaseReplacement = z.output<
  typeof approvePurchaseReplacement
>;
export type RecordPurchaseReplacementReceipt = z.output<
  typeof recordPurchaseReplacementReceipt
>;
export type PurchaseReplacement = z.output<typeof purchaseReplacement>;
export type PurchaseReplacementReceipt = z.output<
  typeof purchaseReplacementReceipt
>;
