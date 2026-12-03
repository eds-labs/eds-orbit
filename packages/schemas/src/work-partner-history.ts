import { z } from "zod";

export const workStatusCategories = [
  "backlog",
  "todo",
  "in_progress",
  "blocked",
  "in_review",
  "done",
  "canceled",
] as const;

const timestamp = z.iso
  .datetime()
  .refine((value) => !value.startsWith("0000-"));

const cursor = z.strictObject({
  createdAt: timestamp,
  id: z.uuid(),
});

export const workPartnerHistoryQuery = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    afterCreatedAt: timestamp.optional(),
    afterId: z.uuid().optional(),
  })
  .refine(
    ({ afterCreatedAt, afterId }) =>
      Boolean(afterCreatedAt) === Boolean(afterId),
  );

export const workPartnerHistoryView = z.strictObject({
  items: z
    .array(
      cursor.extend({
        linkId: z.uuid(),
        number: z.int().positive(),
        title: z.string(),
        statusCategory: z.enum(workStatusCategories),
        updatedAt: z.iso.datetime(),
        archivedAt: z.iso.datetime().nullable(),
      }),
    )
    .max(100),
  next: cursor.nullable(),
});

export const workPartnerTaskLinkInput = z.strictObject({
  taskNumber: z.int().min(1).max(2_147_483_647),
});

export const workPartnerTaskLinkView = z.strictObject({
  linkId: z.uuid(),
  taskId: z.uuid(),
});

export const workPartnerTaskUnlinkView = z.strictObject({
  linkId: z.uuid(),
  removed: z.literal(true),
});

export type WorkPartnerHistory = z.output<typeof workPartnerHistoryView>;
export type WorkPartnerTaskLink = z.output<typeof workPartnerTaskLinkView>;
