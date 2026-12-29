import { z } from "zod";
import { dispatchManagedShipmentInput } from "./logistics-managed-shipment.ts";

const uuid = z.uuid().toLowerCase();
const version = z.int().positive();
const approvalHash = z.string().regex(/^[a-f0-9]{64}$/u);
export const shipmentWorkflowBatchAction = z.enum([
  "book",
  "print",
  "handover",
]);
const selection = z.strictObject({
  shipmentId: uuid,
  version,
  trackingNumber: dispatchManagedShipmentInput.shape.trackingNumber,
});
const entries = z
  .array(selection)
  .min(1)
  .max(25)
  .refine(
    (items) =>
      new Set(items.map(({ shipmentId }) => shipmentId)).size === items.length,
    { message: "Duplicate parcels" },
  );

export const shipmentWorkflowBatchPreviewInput = z
  .strictObject({
    action: shipmentWorkflowBatchAction,
    entries,
  })
  .refine(
    ({ action, entries }) =>
      action === "handover" ||
      entries.every(({ trackingNumber }) => trackingNumber === undefined),
    {
      message: "Tracking numbers are accepted for handover only",
      path: ["entries"],
    },
  );

export const shipmentWorkflowBatchExecuteInput =
  shipmentWorkflowBatchPreviewInput.safeExtend({
    id: uuid,
    approvalHash,
    confirmed: z.literal(true),
  });

const result = selection.omit({ trackingNumber: true }).extend({
  code: z.string().optional(),
  labelFileId: uuid.optional(),
  channelRevision: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
});

export const shipmentWorkflowBatchEntry = result.extend({
  status: z.enum([
    "ready",
    "processing",
    "succeeded",
    "skipped",
    "failed",
    "unknown",
  ]),
});

export const shipmentWorkflowBatchPreview = z.strictObject({
  action: shipmentWorkflowBatchAction,
  entries: z.array(
    result.extend({ status: z.enum(["ready", "skipped", "failed"]) }),
  ),
  approvalHash,
});

export const shipmentWorkflowBatch = z.strictObject({
  id: uuid,
  action: shipmentWorkflowBatchAction,
  entries: z.array(shipmentWorkflowBatchEntry),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type ShipmentWorkflowBatchAction = z.infer<
  typeof shipmentWorkflowBatchAction
>;
export type ShipmentWorkflowBatch = z.infer<typeof shipmentWorkflowBatch>;
export type ShipmentWorkflowBatchEntry = z.infer<
  typeof shipmentWorkflowBatchEntry
>;
export type ShipmentWorkflowBatchExecuteInput = z.infer<
  typeof shipmentWorkflowBatchExecuteInput
>;
export type ShipmentWorkflowBatchPreviewInput = z.infer<
  typeof shipmentWorkflowBatchPreviewInput
>;
export type ShipmentWorkflowBatchPreview = z.infer<
  typeof shipmentWorkflowBatchPreview
>;
