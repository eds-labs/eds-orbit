import { z } from "zod";

export const crmPartnerChangeTypes = [
  "update_identity",
  "save_address",
  "remove_address",
  "save_contact",
  "remove_contact",
] as const;

const cursor = z.strictObject({
  createdAt: z.iso.datetime().refine((value) => !value.startsWith("0000-")),
  id: z.uuid(),
});

export const crmPartnerChangeQuery = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    afterCreatedAt: cursor.shape.createdAt.optional(),
    afterId: cursor.shape.id.optional(),
  })
  .refine(
    ({ afterCreatedAt, afterId }) =>
      Boolean(afterCreatedAt) === Boolean(afterId),
  );

export const crmPartnerChangeHistory = z.strictObject({
  items: z
    .array(
      cursor.extend({
        operation: z.enum(crmPartnerChangeTypes),
      }),
    )
    .max(100),
  next: cursor.nullable(),
});

export type CrmPartnerChangeHistory = z.output<typeof crmPartnerChangeHistory>;
