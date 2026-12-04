import { z } from "zod";

export const supplierPaymentTermOptionsQuery = z.strictObject({
  q: z.string().trim().max(100).default(""),
  currentId: z.uuid().optional(),
  on: z.iso.date().optional(),
});

const termOption = z.strictObject({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
});

export const supplierPaymentTermOptionsView = z.strictObject({
  defaultPaymentTermId: z.uuid().nullable(),
  payment: z
    .strictObject({
      items: z.array(termOption).max(50),
      current: termOption.nullable(),
      hasMore: z.boolean(),
    })
    .nullable(),
});

export type SupplierPaymentTermOptionsView = z.output<
  typeof supplierPaymentTermOptionsView
>;
