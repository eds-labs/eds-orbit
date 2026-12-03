import { z } from "zod";

const timestamp = z.iso
  .datetime()
  .refine((value) => !value.startsWith("0000-"));
const cursor = z.strictObject({ startsAt: timestamp, id: z.uuid() });

export const calendarPartnerHistoryQuery = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    afterStartsAt: timestamp.optional(),
    afterId: z.uuid().optional(),
  })
  .refine(
    ({ afterStartsAt, afterId }) => Boolean(afterStartsAt) === Boolean(afterId),
  );

export const calendarPartnerHistoryView = z.strictObject({
  canLink: z.boolean(),
  items: z
    .array(
      cursor.extend({
        linkId: z.uuid(),
        title: z.string(),
        endsAt: timestamp,
        timeZone: z.string(),
        canUnlink: z.boolean(),
      }),
    )
    .max(100),
  next: cursor.nullable(),
});

export const calendarPartnerLinkInput = z.strictObject({ sessionId: z.uuid() });
export const calendarPartnerLinkView = calendarPartnerLinkInput.extend({
  linkId: z.uuid(),
});
export const calendarPartnerUnlinkView = z.strictObject({
  linkId: z.uuid(),
  removed: z.literal(true),
});

export type CalendarPartnerHistory = z.output<
  typeof calendarPartnerHistoryView
>;
export type CalendarPartnerLink = z.output<typeof calendarPartnerLinkView>;
