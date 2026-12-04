import { z } from "zod";

export const supplierPaymentTermOptionsQuery = z.strictObject({
  q: z.string().trim().max(100).default(""),
  currentId: z.uuid().optional(),
  on: z.iso.date().optional(),
});

const paymentOption = z.strictObject({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
});

const paymentOptions = z
  .strictObject({
    items: z.array(paymentOption).max(50),
    current: paymentOption.nullable(),
    hasMore: z.boolean(),
  })
  .nullable();

export const supplierPaymentTermOptionsView = z.strictObject({
  defaultPaymentTermId: z.uuid().nullable(),
  payment: paymentOptions,
});

export const supplierPaymentMethodOptionsView = z.strictObject({
  defaultPaymentMethodId: z.uuid().nullable(),
  payment: paymentOptions,
});

export type SupplierPaymentTermOptionsView = z.output<
  typeof supplierPaymentTermOptionsView
>;

export type SupplierPaymentMethodOptionsView = z.output<
  typeof supplierPaymentMethodOptionsView
>;
