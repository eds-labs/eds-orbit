import { z } from "zod";
import { purchaseReceiptQuantity } from "./purchasing-receipts.ts";
import {
  supplierReturnAddressSelection,
  supplierReturnAddressSnapshot,
} from "./purchasing-supplier-document.ts";

const uuid = z.uuid().toLowerCase();
const reason = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((value) => !value.includes("\0"));
const destinationCountry = z.string().regex(/^[A-Z]{2}$/);
const stockQuantity = z.int().positive().max(2_147_483_647);
const requestedLine = z.strictObject({
  sourceReceiptLineId: uuid,
  quantity: purchaseReceiptQuantity,
});

export const createSupplierReturn = z
  .strictObject({
    requestId: uuid,
    reason,
    destinationCountry,
    destinationAddress: supplierReturnAddressSelection.optional(),
    lines: z.array(requestedLine).min(1).max(20),
  })
  .refine(
    ({ lines }) =>
      new Set(lines.map(({ sourceReceiptLineId }) => sourceReceiptLineId))
        .size === lines.length,
  );

export const supplierReturn = z.strictObject({
  id: uuid,
  orderId: uuid,
  requestId: uuid,
  reason,
  destinationCountry,
  destinationAddress: supplierReturnAddressSnapshot.optional(),
  returnedAt: z.iso.datetime(),
  lines: z
    .array(
      requestedLine.extend({
        id: uuid,
        orderLineId: uuid,
        stockPositionId: uuid,
        stockQuantity,
        movementId: uuid,
      }),
    )
    .min(1)
    .max(20),
});

export const supplierReturnQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export const supplierReturnPage = z.strictObject({
  items: z.array(supplierReturn),
  page: z.int().positive(),
  pageSize: z.int().positive(),
  total: z.int().nonnegative(),
});
export const supplierReturnableQuantity = z.strictObject({
  quantity: z.string().regex(/^\d{1,12}\.\d{6}$/),
  stockQuantity: z.int().nonnegative().max(2_147_483_647),
});

export type CreateSupplierReturn = z.output<typeof createSupplierReturn>;
export type SupplierReturn = z.output<typeof supplierReturn>;
export type SupplierReturnPage = z.output<typeof supplierReturnPage>;
