import { z } from "zod";
import {
  actualShippingCostInput,
  actualShippingCostView,
} from "./logistics-actual-cost.ts";
import {
  parcelInput,
  shipmentInput,
  trackingInput,
} from "./customer-shipping.ts";
import { shippingMethodSnapshot } from "./logistics-shipping-master.ts";

const uuid = z.uuid().toLowerCase();
const unweighedManualParcel = parcelInput.extend({
  weightGrams: z.null(),
  transport: z.never().optional(),
});
export const managedParcel = z.union([parcelInput, unweighedManualParcel]);
const managedShipmentDraft = z.strictObject({
  deliveryId: uuid,
  parcel: z.union([
    parcelInput.omit({ sender: true }),
    unweighedManualParcel.omit({ sender: true }),
  ]),
  lines: shipmentInput.shape.lines,
});
const uniquePositions = ({ lines }: z.infer<typeof managedShipmentDraft>) =>
  new Set(lines.map(({ lineId }) => lineId.toLowerCase())).size ===
  lines.length;
const positionIssue = { message: "Duplicate positions", path: ["lines"] };
export const managedShipmentDraftInput = managedShipmentDraft.refine(
  uniquePositions,
  positionIssue,
);
export const createManagedShipmentInput = managedShipmentDraft
  .extend({
    externalKey: shipmentInput.shape.externalKey,
    methodId: uuid,
    replacesShipmentId: uuid.optional(),
    methodVersion: z.int().positive(),
    tariffDecisionKey: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
  })
  .refine(uniquePositions, positionIssue);

const manualTrackingNumber = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/u);

export const dispatchManagedShipmentInput = z.strictObject({
  externalKey: shipmentInput.shape.externalKey,
  confirmed: z.literal(true),
  trackingNumber: manualTrackingNumber.optional(),
  labelFileId: uuid.optional(),
  actualCost: actualShippingCostInput.optional(),
  actualCostBasis: z.enum(["net", "gross"]).optional(),
});

export const managedTrackingEventInput = trackingInput.extend({
  externalKey: trackingInput.shape.externalKey.refine(
    (value) =>
      !value.startsWith("managed:") && !value.startsWith("return-handoff:"),
  ),
  state: z.enum(["in_transit", "out_for_delivery", "delivered"]),
  trackingNumber: manualTrackingNumber,
});

export const managedTrackingEventView = z.strictObject({
  id: uuid,
  shipmentId: uuid,
  externalKey: z.string(),
  state: managedTrackingEventInput.shape.state,
  occurredAt: z.iso.datetime(),
  notified: z.boolean(),
});

export type ManagedTrackingEventInput = z.infer<
  typeof managedTrackingEventInput
>;

export const managedShipmentView = z.strictObject({
  shipmentId: uuid,
  status: z.string(),
  bookingState: z.string(),
  trackingNumber: z.string().nullable(),
  trackingUrl: z.url({ protocol: /^https$/ }).nullable(),
  labelFileId: uuid.nullable(),
  dispatchedAt: z.iso.datetime().nullable(),
  actualCost: actualShippingCostView.nullable(),
  method: shippingMethodSnapshot,
});

export const shippingMethodOptions = z.strictObject({
  items: z.array(shippingMethodSnapshot),
});
export type CreateManagedShipmentInput = z.infer<
  typeof createManagedShipmentInput
>;
export type DispatchManagedShipmentInput = z.infer<
  typeof dispatchManagedShipmentInput
>;
export type ManagedShipmentView = z.infer<typeof managedShipmentView>;

export type ManagedShipmentDraftInput = z.infer<
  typeof managedShipmentDraftInput
>;
