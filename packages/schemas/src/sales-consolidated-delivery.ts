import { z } from "zod";
import { saleTransportContext } from "./customer-shipping.ts";
import {
  salesDeliveryAssistantView,
  salesDeliveryDestination,
  salesDeliveryPreviewView,
} from "./sales-delivery-assistant.ts";
import { salesLineQuantity } from "./sales-line.ts";

export const CONSOLIDATED_DELIVERY_LIMIT = 25;
const lineLimit = 100;
const uuid = z.uuid().toLowerCase();
const approvalHash = z.string().regex(/^[0-9a-f]{64}$/u);
const deliveredOn = z.iso.date();

function distinct(ids: string[]) {
  return new Set(ids).size === ids.length;
}

export const consolidatedDeliveryOverviewInput = z.strictObject({
  orderIds: z
    .array(uuid)
    .min(2)
    .max(CONSOLIDATED_DELIVERY_LIMIT)
    .refine(distinct),
});

const orderOption = z.strictObject({
  orderId: uuid,
  orderReference: z.string().optional(),
  assistant: salesDeliveryAssistantView.optional(),
  unavailableCode: z.string().optional(),
});
const compatibleGroup = z.strictObject({
  id: z.string(),
  orderIds: z.array(uuid).min(1).max(CONSOLIDATED_DELIVERY_LIMIT),
  reasons: z.array(z.string()),
});
export const consolidatedDeliveryOverviewView = z.strictObject({
  orders: z.array(orderOption).min(2).max(CONSOLIDATED_DELIVERY_LIMIT),
  groups: z.array(compatibleGroup).max(CONSOLIDATED_DELIVERY_LIMIT),
});

const quantityInput = z.strictObject({
  lineId: uuid,
  quantity: salesLineQuantity,
});
const sourceInput = z.strictObject({
  orderId: uuid,
  lines: z.array(quantityInput).min(1).max(lineLimit),
});
export const consolidatedDeliveryPreviewInput = z.strictObject({
  deliveredOn,
  transport: saleTransportContext.optional(),
  sources: z
    .array(sourceInput)
    .min(2)
    .max(CONSOLIDATED_DELIVERY_LIMIT)
    .refine((sources) => distinct(sources.map(({ orderId }) => orderId)))
    .refine((sources) => {
      const positions = sources.flatMap(({ lines }) =>
        lines.map(({ lineId }) => lineId),
      );
      return positions.length <= lineLimit && distinct(positions);
    }),
});
export const consolidatedDeliveryBookingInput =
  consolidatedDeliveryPreviewInput.extend({
    externalKey: uuid,
    approvalHash,
    confirmed: z.literal(true),
  });

export const consolidatedDeliveryPreviewView = z.strictObject({
  deliveredOn,
  destination: salesDeliveryDestination.nullable(),
  approvalHash,
  orders: z
    .array(salesDeliveryPreviewView)
    .min(2)
    .max(CONSOLIDATED_DELIVERY_LIMIT),
});

const bookedOrder = z.strictObject({
  orderId: uuid,
  reference: z.string(),
  revision: z.int().positive().optional(),
  lines: z
    .array(quantityInput.extend({ unit: z.string().optional() }))
    .min(1)
    .max(lineLimit),
});
export const consolidatedDeliveryBookingView = z.strictObject({
  id: uuid,
  reference: z.string(),
  deliveredOn,
  orders: z.array(bookedOrder).min(2).max(CONSOLIDATED_DELIVERY_LIMIT),
});

export type ConsolidatedDeliveryOverview = z.output<
  typeof consolidatedDeliveryOverviewView
>;
export type ConsolidatedDeliveryPreviewInput = z.output<
  typeof consolidatedDeliveryPreviewInput
>;
export type ConsolidatedDeliveryPreview = z.output<
  typeof consolidatedDeliveryPreviewView
>;
export type ConsolidatedDeliveryBooking = z.output<
  typeof consolidatedDeliveryBookingView
>;
