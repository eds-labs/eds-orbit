import { z } from "zod";
import { isErpCountryCode } from "../../module-contracts/src/countries.ts";
import { saleTransportContext } from "./customer-shipping.ts";
import { salesShippingMethod } from "./sales-delivery-details.ts";
import { salesLineQuantity, salesQuantityValue } from "./sales-line.ts";

const uuid = z.uuid().toLowerCase();
const approvalHash = z.string().regex(/^[0-9a-f]{64}$/u);
const date = z.iso.date();

export const salesDeliveryDestination = z.strictObject({
  kind: z.enum(["delivery", "pickup", "service"]),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/u)
    .refine(isErpCountryCode),
});

const deliveryLine = z.strictObject({
  lineId: uuid,
  quantity: salesLineQuantity,
});

export const salesDeliveryPreviewInput = z.strictObject({
  deliveredOn: date,
  destination: salesDeliveryDestination.optional(),
  transport: saleTransportContext.optional(),
  shippingMethodId: uuid.nullable().optional(),
  lines: z
    .array(deliveryLine)
    .min(1)
    .max(100)
    .refine(
      (lines) =>
        new Set(lines.map(({ lineId }) => lineId)).size === lines.length,
      "Duplicate delivery positions",
    ),
});

export const salesDeliveryBookingInput = salesDeliveryPreviewInput.extend({
  externalKey: uuid,
  approvalHash,
  confirmed: z.literal(true),
});

const assistantLine = z.strictObject({
  lineId: uuid,
  description: z.string(),
  unit: z.string().optional(),
  outstanding: salesQuantityValue,
  reserved: salesQuantityValue,
  stockLocations: z.array(z.string()).optional(),
  available: salesQuantityValue.nullable(),
  recommended: salesQuantityValue,
  physical: z.boolean(),
  requiresServiceProof: z.boolean().optional(),
});

export const salesDeliveryAssistantView = z.strictObject({
  orderId: uuid,
  orderReference: z.string(),
  deliveredOn: date,
  destination: salesDeliveryDestination.nullable(),
  shippingMethod: salesShippingMethod.nullable().optional(),
  lines: z.array(assistantLine).max(100),
});

export const salesDispatchDeliveryAssistantView =
  salesDeliveryAssistantView.extend({
    dispatchToken: approvalHash,
    activePick: z.boolean(),
    partialDeliveryAllowed: z.boolean(),
  });

export const salesDispatchDeliveryPreviewInput =
  salesDeliveryPreviewInput.extend({
    dispatchToken: approvalHash,
  });

export const salesDispatchDeliveryBookingInput =
  salesDeliveryBookingInput.extend({
    dispatchToken: approvalHash,
  });

export const salesDeliveryPreviewView = salesDeliveryAssistantView.extend({
  approvalHash,
  orderRevision: z.int().positive().optional(),
  lines: z
    .array(
      assistantLine.extend({
        quantity: salesLineQuantity,
        additionalReservation: salesQuantityValue,
        remaining: salesQuantityValue,
      }),
    )
    .min(1)
    .max(100),
});

export const salesDeliveryBookingView = z.strictObject({
  id: uuid,
  reference: z.string(),
  orderId: uuid,
  orderRevision: z.int().positive().optional(),
  deliveredOn: date,
  lines: z.array(deliveryLine).min(1).max(100),
});

export type SalesDeliveryAssistant = z.output<
  typeof salesDeliveryAssistantView
>;
export type SalesDispatchDeliveryAssistant = z.output<
  typeof salesDispatchDeliveryAssistantView
>;
export type SalesDeliveryPreviewInput = z.output<
  typeof salesDeliveryPreviewInput
>;
export type SalesDeliveryPreview = z.output<typeof salesDeliveryPreviewView>;
export type SalesDeliveryBooking = z.output<typeof salesDeliveryBookingView>;
