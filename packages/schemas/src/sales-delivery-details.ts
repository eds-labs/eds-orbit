import { z } from "zod";

export const SALES_DELIVERY_TEXT_LIMIT = 1000;

const deliveryText = z
  .string()
  .trim()
  .min(1)
  .max(SALES_DELIVERY_TEXT_LIMIT)
  .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+$/u);

export const salesShippingMethod = z.strictObject({
  id: z.uuid(),
  name: z.string(),
});

export type SalesShippingMethod = z.infer<typeof salesShippingMethod>;

export const salesShippingMethodOptionsView = z.strictObject({
  items: z.array(salesShippingMethod),
});

export type SalesShippingMethodOptionsView = z.infer<typeof salesShippingMethodOptionsView>;

export const salesDeliveryDetails = z.strictObject({
  deliveryTerms: deliveryText.nullable(),
  dispatchInstructions: deliveryText.nullable(),
  shippingMethod: salesShippingMethod.nullable().optional(),
});

export const salesDeliveryDefaultsView = salesDeliveryDetails.extend({
  version: z.int().positive(),
});

export const salesDeliverySelection = salesDeliveryDetails.omit({ shippingMethod: true }).partial().extend({
  shippingMethodId: z.uuid().toLowerCase().nullable().optional(),
  expectedProfileVersion: z.int().positive().nullable().optional(),
});

export type SalesDeliveryDetails = z.infer<typeof salesDeliveryDetails>;
export type SalesDeliveryDefaults = z.infer<typeof salesDeliveryDefaultsView>;
export type SalesDeliverySelection = z.infer<typeof salesDeliverySelection>;
