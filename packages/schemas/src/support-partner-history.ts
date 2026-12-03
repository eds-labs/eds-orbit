import { z } from "zod";

const timestamp = z.iso
  .datetime()
  .refine((value) => !value.startsWith("0000-"));

const cursor = z.strictObject({
  createdAt: timestamp,
  id: z.uuid(),
});

export const supportPartnerHistoryQuery = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    afterCreatedAt: timestamp.optional(),
    afterId: z.uuid().optional(),
  })
  .refine(
    ({ afterCreatedAt, afterId }) =>
      Boolean(afterCreatedAt) === Boolean(afterId),
  );

export const supportPartnerHistoryView = z.strictObject({
  items: z
    .array(
      cursor.extend({
        linkId: z.uuid(),
        number: z.int().positive(),
        subject: z.string(),
        status: z.enum([
          "new",
          "open",
          "pending_customer",
          "pending_internal",
          "resolved",
          "closed",
        ]),
        updatedAt: z.iso.datetime(),
      }),
    )
    .max(100),
  next: cursor.nullable(),
});

export const supportPartnerTicketLinkInput = z.strictObject({
  ticketNumber: z.int().min(1).max(2_147_483_647),
});

export const supportPartnerTicketLinkView = z.strictObject({
  linkId: z.uuid(),
  ticketId: z.uuid(),
});

export const supportPartnerTicketUnlinkView = z.strictObject({
  linkId: z.uuid(),
  removed: z.literal(true),
});

export type SupportPartnerHistory = z.output<typeof supportPartnerHistoryView>;
export type SupportPartnerTicketLink = z.output<
  typeof supportPartnerTicketLinkView
>;
