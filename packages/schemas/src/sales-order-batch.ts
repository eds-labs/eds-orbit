import { z } from "zod";
import { printDocumentKind, printLocation } from "./erp-document-output.ts";
import { SALES_DELIVERY_BATCH_LIMIT } from "./sales-delivery-batch.ts";

const id = z.uuid().toLowerCase();
const orderIds = z
  .array(id)
  .min(1)
  .max(SALES_DELIVERY_BATCH_LIMIT)
  .refine((ids) => new Set(ids).size === ids.length, "Duplicate orders");
const identity = z.object({ id, orderIds });
export const orderBatchCreate = z.discriminatedUnion("action", [
  identity.extend({ action: z.literal("release") }).strict(),
  identity.extend({ action: z.literal("invoice_draft") }).strict(),
  identity
    .extend({
      action: z.literal("print"),
      kind: printDocumentKind,
      location: printLocation,
    })
    .strict(),
]);
export const orderBatchEntry = z.strictObject({
  id,
  orderId: id,
  sourceId: id.optional(),
  reference: z.string().optional(),
  state: z.enum(["ready", "skipped", "queued", "succeeded", "failed"]),
  code: z.string().optional(),
  resultId: id.optional(),
  details: z.string().optional(),
});
export const orderBatchView = z.strictObject({
  id,
  action: z.enum(["release", "invoice_draft", "print"]),
  revision: z.int().positive(),
  entries: z.array(orderBatchEntry),
});
export const orderBatchConfirm = z.strictObject({
  revision: z.int().positive(),
  confirmed: z.literal(true),
});
export const orderBatchRetry = z.strictObject({
  revision: z.int().positive(),
  entryId: id,
});
export type OrderBatchCreate = z.infer<typeof orderBatchCreate>;
export type OrderBatchEntry = z.infer<typeof orderBatchEntry>;
export type OrderBatchView = z.infer<typeof orderBatchView>;

export const orderBatchHistory = z
  .array(
    orderBatchView
      .pick({ id: true, action: true })
      .extend({ updatedAt: z.iso.datetime() }),
  )
  .max(20);
