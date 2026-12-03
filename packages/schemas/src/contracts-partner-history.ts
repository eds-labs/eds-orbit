import { z } from "zod";

const timestamp = z.iso
  .datetime()
  .refine((value) => !value.startsWith("0000-"));

const cursor = z.strictObject({
  createdAt: timestamp,
  id: z.uuid(),
});

export const contractsPartnerHistoryQuery = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    afterCreatedAt: timestamp.optional(),
    afterId: z.uuid().optional(),
  })
  .refine(
    ({ afterCreatedAt, afterId }) =>
      Boolean(afterCreatedAt) === Boolean(afterId),
  );

export const contractsPartnerHistoryView = z.strictObject({
  items: z
    .array(
      cursor.extend({
        title: z.string(),
        kind: z.enum(["supplier", "customer"]),
        activeRevision: z
          .strictObject({
            number: z.int().positive(),
            deadlineAt: z.iso.datetime(),
            timeZone: z.string(),
          })
          .nullable(),
      }),
    )
    .max(100),
  next: cursor.nullable(),
});

export type ContractsPartnerHistory = z.output<
  typeof contractsPartnerHistoryView
>;
