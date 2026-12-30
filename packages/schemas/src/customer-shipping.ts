import { z } from "zod";
import { transportMode } from "./inventory-regulatory-technical.ts";
const text = z.string().trim().min(1).max(250);
export const shippingAddress = z
  .object({
    name: text,
    street: text,
    postalCode: text,
    city: text,
    country: z.string().regex(/^[A-Z]{2}$/),
  })
  .strict();
const carrier = z.string().regex(/^[a-z0-9_-]{1,50}$/);
export const parcelMeasures = z.strictObject({
  weightGrams: z.number().int().min(1).max(70000),
  lengthMm: z.number().int().min(1).max(3000),
  widthMm: z.number().int().min(1).max(3000),
  heightMm: z.number().int().min(1).max(3000),
});
export const shipmentMaterialContext = z.strictObject({
  mode: transportMode,
  packaging: text,
  condition: z.enum(["normal", "damaged", "defective"]),
});
export const saleTransportContext = shipmentMaterialContext.extend({
  carrier,
  service: text,
  ...parcelMeasures.shape,
});
export const parcelInput = parcelMeasures.extend({
  sender: shippingAddress,
  recipient: shippingAddress,
  transport: shipmentMaterialContext.optional(),
});
export const shipmentInput = z
  .object({
    externalKey: z.string().trim().min(1).max(120),
    deliveryId: z.uuid(),
    carrier,
    service: text,
    parcel: parcelInput,
    lines: z
      .array(
        z
          .object({
            lineId: z.uuid(),
            quantity: z.number().int().positive().max(1000000),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict()
  .refine(
    (i) => new Set(i.lines.map((l) => l.lineId)).size === i.lines.length,
    "Duplicate positions",
  );
export const trackingState = z.enum([
  "label_created",
  "in_transit",
  "out_for_delivery",
  "delivered",
]);
export const trackingInput = z
  .object({
    externalKey: z.string().trim().min(1).max(160),
    state: trackingState,
    occurredAt: z.iso.datetime({ offset: true }),
  })
  .strict();
export const returnInput = z
  .object({
    externalKey: z.string().trim().min(1).max(120),
    reason: text,
    customerMessage: text,
    returnTransport: saleTransportContext.optional(),
  })
  .strict();
export const portalInviteInput = z
  .object({ contactId: z.uuid(), expiresAt: z.iso.datetime({ offset: true }) })
  .strict();
export const portalGrantInput = z
  .object({
    memberId: z.uuid(),
    kind: z.enum(["document", "offer", "shipment", "return"]),
    objectId: z.uuid(),
    canDecide: z.boolean().default(false),
  })
  .strict();
export type ShipmentInput = z.infer<typeof shipmentInput>;
export type TrackingInput = z.infer<typeof trackingInput>;
