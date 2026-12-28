import { z } from "zod";
import {
  salesDeliveryBookingView,
  salesDeliveryPreviewView,
} from "./sales-delivery-assistant.ts";

export const SALES_DELIVERY_BATCH_LIMIT = 25;
const uuid = z.uuid().toLowerCase();
const approvalHash = z.string().regex(/^[0-9a-f]{64}$/u);
const selectedOrders = z
  .array(uuid)
  .min(2)
  .max(SALES_DELIVERY_BATCH_LIMIT)
  .refine((ids) => new Set(ids).size === ids.length, "Duplicate orders");

export const salesDeliveryBatchCreateInput = z.strictObject({
  id: uuid,
  orderIds: selectedOrders,
  dispatch: z.literal(true).optional(),
});
export const salesDeliveryBatchBookInput = z.strictObject({
  attemptId: uuid,
  approvalHash,
  confirmed: z.literal(true),
});
export const salesDeliveryBatchConfirmInput = z.strictObject({
  confirmed: z.literal(true),
  entries: z.array(salesDeliveryBatchBookInput.omit({ confirmed: true }).extend({ orderId: uuid }))
    .min(1).max(SALES_DELIVERY_BATCH_LIMIT)
    .refine((entries) => new Set(entries.map(({ orderId }) => orderId)).size === entries.length),
});
export const salesDeliveryBatchReconcileInput =
  salesDeliveryBatchBookInput.omit({
    confirmed: true,
  });
export const salesDeliveryBatchRetryInput =
  salesDeliveryBatchReconcileInput.pick({ attemptId: true });

const batchPreviewLine = salesDeliveryPreviewView.shape.lines.element.pick({
  lineId: true,
  description: true,
  unit: true,
  quantity: true,
  remaining: true,
});
export const salesDeliveryBatchPreviewView = salesDeliveryPreviewView
  .pick({
    orderId: true,
    orderReference: true,
    deliveredOn: true,
    destination: true,
    approvalHash: true,
  })
  .extend({ lines: z.array(batchPreviewLine).min(1).max(100) });

export const salesDeliveryBatchEntryView = z.strictObject({
  orderId: uuid,
  reference: z.string().optional(),
  status: z.enum(["ready", "succeeded", "skipped", "failed", "unknown"]),
  preview: salesDeliveryBatchPreviewView.optional(),
  attemptId: uuid.optional(),
  retry: z.literal(true).optional(),
  queued: z.literal(true).optional(),
  delivery: salesDeliveryBookingView.optional(),
  code: z.string().optional(),
});

const batchIdentity = {
  id: uuid,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};
export const salesDeliveryBatchView = z.strictObject({
  ...batchIdentity,
  entries: z
    .array(salesDeliveryBatchEntryView)
    .min(2)
    .max(SALES_DELIVERY_BATCH_LIMIT),
});

const count = z.int().min(0).max(SALES_DELIVERY_BATCH_LIMIT);
export const salesDeliveryBatchSummaryView = z.strictObject({
  ...batchIdentity,
  counts: z.strictObject({
    ready: count,
    succeeded: count,
    skipped: count,
    failed: count,
    unknown: count,
  }),
});
export const salesDeliveryBatchListView = z.strictObject({
  items: z.array(salesDeliveryBatchSummaryView).max(20),
});

export type SalesDeliveryBatchEntry = z.output<
  typeof salesDeliveryBatchEntryView
>;
export type SalesDeliveryBatch = z.output<typeof salesDeliveryBatchView>;
export type SalesDeliveryBatchSummary = z.output<
  typeof salesDeliveryBatchSummaryView
>;

export type SalesDeliveryBatchPreview = z.output<
  typeof salesDeliveryBatchPreviewView
>;
