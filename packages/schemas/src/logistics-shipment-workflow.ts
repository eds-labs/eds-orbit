import { z } from "zod";
import { parcelInput, shipmentInput, shippingAddress } from "./customer-shipping.ts";
import { dispatchManagedShipmentInput } from "./logistics-managed-shipment.ts";
import { shipmentParcelLines } from "./logistics-parcel-lines.ts";
import { shippingMethodSnapshot } from "./logistics-shipping-master.ts";

const uuid = z.uuid().toLowerCase();
const expectedVersion = z.int().positive();

export const shipmentWorkflowVersionInput = z.strictObject({ expectedVersion });

export const shipmentWorkflowEditInput = shipmentWorkflowVersionInput.extend({
  parcel: parcelInput.omit({ sender: true }),
  lines: shipmentInput.shape.lines,
}).refine(
  ({ lines }) => new Set(lines.map(({ lineId }) => lineId.toLowerCase())).size === lines.length,
  { message: "Duplicate positions", path: ["lines"] },
);

export const shipmentWorkflowCancelInput = shipmentWorkflowVersionInput.extend({
  requestId: uuid,
  reason: z.string().trim().min(1).max(500),
  externalConfirmation: z.string().trim().min(1).max(200).optional(),
});

export const shipmentWorkflowHandoverInput = dispatchManagedShipmentInput.extend({
  expectedVersion,
});

export const shipmentWorkflowParcel = z.strictObject({
  id: uuid,
  version: expectedVersion,
  parcel: parcelInput,
  lines: shipmentInput.shape.lines,
  method: shippingMethodSnapshot.nullable(),
  status: z.string(),
  bookingState: z.string(),
  cancellationState: z.enum(["active", "void_pending", "cancelled"]),
  cancellationReason: z.string().nullable(),
  replacesShipmentId: uuid.nullable(),
  trackingNumber: z.string().nullable(),
  trackingUrl: z.url({ protocol: /^https$/ }).nullable(),
  labelFileId: uuid.nullable(),
  handedOverAt: z.iso.datetime().nullable(),
  canEdit: z.boolean(),
  canCancel: z.boolean(),
  canBook: z.boolean(),
  canHandover: z.boolean(),
});

export const shipmentWorkflowDelivery = z.strictObject({
  deliveryId: uuid,
  defaults: z.strictObject({
    methodId: uuid.nullable(),
    recipient: shippingAddress.nullable(),
  }),
  parcelLines: shipmentParcelLines.shape.items,
  items: z.array(shipmentWorkflowParcel),
});

export type ShipmentWorkflowParcel = z.infer<typeof shipmentWorkflowParcel>;
export type ShipmentWorkflowDelivery = z.infer<typeof shipmentWorkflowDelivery>;
export type ShipmentWorkflowEditInput = z.infer<typeof shipmentWorkflowEditInput>;
export type ShipmentWorkflowCancelInput = z.infer<typeof shipmentWorkflowCancelInput>;
export type ShipmentWorkflowHandoverInput = z.infer<typeof shipmentWorkflowHandoverInput>;
