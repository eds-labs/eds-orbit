import { z } from "zod";
import { paymentConditionKind } from "./payment-conditions.ts";

export const customerConditionOptionsQuery = z.strictObject({
  kind: paymentConditionKind.optional(),
  q: z.string().trim().max(100).default(""),
  currentId: z.uuid().optional(),
});

const paymentOption = z.strictObject({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
});

export const customerConditionOptionsView = z.strictObject({
  currencies: z.array(z.string()),
  payment: z
    .strictObject({
      items: z.array(paymentOption).max(50),
      current: paymentOption.nullable(),
      hasMore: z.boolean(),
    })
    .nullable(),
});

export type CustomerConditionOptions = z.infer<
  typeof customerConditionOptionsView
>;

export const customerOfferDefaultsView = z.strictObject({
  defaultCurrency: z.string().nullable(),
  defaultPaymentMethodId: z.uuid().nullable(),
  defaultPaymentTermId: z.uuid().nullable(),
});
export type CustomerOfferDefaults = z.infer<typeof customerOfferDefaultsView>;
