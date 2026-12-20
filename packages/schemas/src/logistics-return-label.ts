import { z } from "zod";
import { trackingInput } from "./customer-shipping.ts";
import { actualShippingCostInput } from "./logistics-actual-cost.ts";

export const externalReturnDispatchInput = z.strictObject({
  externalKey: trackingInput.shape.externalKey,
  confirmed: z.literal(true),
  trackingNumber: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/u)
    .optional(),
  actualCost: actualShippingCostInput.optional(),
});
export const externalReturnDispatchView = z.strictObject({
  shipmentId: z.uuid(),
  bookingState: z.literal("managed_dispatched"),
  status: z.string(),
  trackingNumber: z.string().nullable(),
  labelFileId: z.uuid().nullable(),
});
export const externalReturnLabelView = z.strictObject({ id: z.uuid() });

export type ExternalReturnDispatchInput = z.infer<
  typeof externalReturnDispatchInput
>;
