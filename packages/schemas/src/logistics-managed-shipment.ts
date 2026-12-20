import { z } from "zod";
import { parcelInput, shipmentInput } from "./customer-shipping.ts";
import { shippingMethodSnapshot } from "./logistics-shipping-master.ts";

const uuid = z.uuid().toLowerCase();
export const createManagedShipmentInput = z
  .strictObject({
    externalKey: shipmentInput.shape.externalKey,
    deliveryId: uuid,
    methodId: uuid,
    methodVersion: z.int().positive(),
    parcel: parcelInput.omit({ sender: true }),
    lines: shipmentInput.shape.lines,
  })
  .refine(
    ({ lines }) =>
      new Set(lines.map(({ lineId }) => lineId.toLowerCase())).size ===
      lines.length,
    {
      message: "Duplicate positions",
      path: ["lines"],
    },
  );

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
