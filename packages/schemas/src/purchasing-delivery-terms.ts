import { z } from "zod";

const id = z.uuid().toLowerCase();
const version = z.int().positive().max(2_147_483_647);
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/);
const name = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine((value) => !value.includes("\0"));
const terms = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .refine((value) => !value.includes("\0"));

export const deliveryTermSnapshot = z.strictObject({
  id,
  code,
  name,
  terms,
  version,
});

export const deliveryTerm = deliveryTermSnapshot.extend({
  active: z.boolean(),
});
export const deliveryTermCreate = z.strictObject({ code, name, terms });
export const deliveryTermUpdate = z.strictObject({
  name,
  terms,
  active: z.boolean(),
  version,
});
export const deliveryTermQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  state: z.enum(["active", "all"]).default("active"),
  q: z
    .string()
    .trim()
    .max(160)
    .refine((value) => !value.includes("\0"))
    .optional(),
});
export const deliveryTermPage = z.strictObject({
  items: z.array(deliveryTerm),
  page: z.int().positive(),
  hasMore: z.boolean(),
});

export const supplierDeliveryTermView = z.strictObject({
  supplierVersion: version,
  defaultTerm: deliveryTerm.nullable(),
});
export const supplierDeliveryTermUpdate = z.strictObject({
  supplierVersion: version,
  termId: id.nullable(),
});
export const deliveryTermRevision = deliveryTermSnapshot.pick({
  id: true,
  version: true,
});

export type DeliveryTerm = z.output<typeof deliveryTerm>;
export type DeliveryTermSnapshot = z.output<typeof deliveryTermSnapshot>;
export type DeliveryTermPage = z.output<typeof deliveryTermPage>;
export type SupplierDeliveryTermView = z.output<
  typeof supplierDeliveryTermView
>;
