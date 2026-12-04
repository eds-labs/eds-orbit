import { z } from "zod";

export const crmPartnerNoteKind = z.enum([
  "conversation",
  "customer_internal",
  "supplier_internal",
]);
const uuid = z.uuid().toLowerCase();
const calendarDate = z.iso.date().refine((value) => !value.startsWith("0000-"));
const noteBody = z
  .string()
  .trim()
  .min(1)
  .max(4000)
  .refine((value) => !value.includes("\0"));

export const crmPartnerNoteCreate = z.discriminatedUnion("kind", [
  z.strictObject({
    requestId: uuid,
    kind: z.literal("conversation"),
    body: noteBody,
    occurredOn: calendarDate,
  }),
  z.strictObject({
    requestId: uuid,
    kind: z.enum(["customer_internal", "supplier_internal"]),
    body: noteBody,
  }),
]);

export const crmPartnerNotesQuery = z
  .strictObject({
    kind: crmPartnerNoteKind,
    limit: z.coerce.number().int().min(1).max(25).default(15),
    afterId: uuid.optional(),
    afterCreatedAt: z.iso.datetime({ precision: 3 }).optional(),
  })
  .refine(
    ({ afterId, afterCreatedAt }) =>
      Boolean(afterId) === Boolean(afterCreatedAt),
  );

export const crmPartnerNote = z.strictObject({
  id: uuid,
  kind: crmPartnerNoteKind,
  body: z.string().nullable(),
  occurredOn: calendarDate.nullable(),
  createdAt: z.iso.datetime(),
  redactedAt: z.iso.datetime().nullable(),
  canRedact: z.boolean(),
});

export const crmPartnerNotes = z.strictObject({
  items: z.array(crmPartnerNote).max(25),
  next: z.strictObject({ id: uuid, createdAt: z.iso.datetime() }).nullable(),
});

export type CrmPartnerNoteKind = z.infer<typeof crmPartnerNoteKind>;
export type CrmPartnerNote = z.infer<typeof crmPartnerNote>;
export type CrmPartnerNotes = z.infer<typeof crmPartnerNotes>;
