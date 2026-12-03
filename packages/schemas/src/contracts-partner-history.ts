import { z } from "zod";

const cursor = z.strictObject({
  createdAt: z.iso.datetime(),
  id: z.uuid(),
});

export const contractsPartnerHistoryQuery = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    afterCreatedAt: z.iso.datetime().optional(),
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
