import { z } from "zod";

const id = z.uuid().toLowerCase();
export const purchaseReceiptQuantity = z
  .string()
  .regex(/^\d{1,12}(?:\.\d{1,6})?$/)
  .refine((value) => /[1-9]/.test(value));

export const createPurchaseReceipt = z
  .strictObject({
    requestId: id,
    lines: z
      .array(
        z.strictObject({
          orderLineId: id,
          stockPositionId: id,
          quantity: purchaseReceiptQuantity,
        }),
      )
      .min(1)
      .max(20),
  })
  .refine(
    ({ lines }) =>
      new Set(lines.map(({ orderLineId }) => orderLineId)).size ===
      lines.length,
  );

export const purchaseReceipt = z.strictObject({
  id,
  orderId: id,
  requestId: id,
  receivedAt: z.iso.datetime(),
  lines: z.array(
    z.strictObject({
      id,
      movementId: id,
      orderLineId: id,
      stockPositionId: id,
      quantity: purchaseReceiptQuantity,
      stockQuantity: z.int().positive(),
    }),
  ),
});
export const purchaseReceiptQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export const purchaseReceiptPage = z.strictObject({
  items: z.array(purchaseReceipt),
  page: z.int().positive(),
  pageSize: z.int().positive(),
  total: z.int().nonnegative(),
});
export const purchaseReceiptPositions = z.strictObject({
  items: z.array(
    z.strictObject({
      id,
      location: z.string(),
      unit: z.string(),
    }),
  ),
});
