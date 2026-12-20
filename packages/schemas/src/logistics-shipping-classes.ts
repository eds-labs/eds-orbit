import { z } from "zod";

export const shippingClassKind = z.enum(["standard", "bulky", "dangerous"]);
const name = z.string().trim().min(1).max(120);

export const createShippingClassInput = z.strictObject({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/u),
  name,
  kind: shippingClassKind,
});

export const patchShippingClassInput = z
  .strictObject({
    name: name.optional(),
    kind: shippingClassKind.optional(),
    active: z.boolean().optional(),
    version: z.int().positive(),
  })
  .refine(
    ({ name, kind, active }) =>
      name !== undefined || kind !== undefined || active !== undefined,
  );

export const shippingClassView = z.object({
  id: z.uuid(),
  code: z.string(),
  name,
  kind: shippingClassKind,
  active: z.boolean(),
  version: z.int().positive(),
});

export const shippingClassList = z.object({
  items: z.array(shippingClassView),
});
export type ShippingClass = z.infer<typeof shippingClassView>;
