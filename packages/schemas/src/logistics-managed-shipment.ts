import { z } from "zod";
import { parcelInput, shipmentInput } from "./customer-shipping.ts";
import { shippingMethodSnapshot } from "./logistics-shipping-master.ts";

const uuid = z.uuid().toLowerCase();
const managedShipmentDraft = z.strictObject({
  deliveryId: uuid,
  parcel: parcelInput.omit({ sender: true }),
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
    methodVersion: z.int().positive(),
    tariffDecisionKey: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
  })
  .refine(uniquePositions, positionIssue);

export const dispatchManagedShipmentInput = z.strictObject({
  externalKey: shipmentInput.shape.externalKey,
  confirmed: z.literal(true),
  trackingNumber: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/u)
    .optional(),
  labelFileId: uuid.optional(),
});

export const managedShipmentView = z.strictObject({
  shipmentId: uuid,
  status: z.string(),
  bookingState: z.string(),
  trackingNumber: z.string().nullable(),
  trackingUrl: z.url({ protocol: /^https$/ }).nullable(),
  labelFileId: uuid.nullable(),
  dispatchedAt: z.iso.datetime().nullable(),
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
