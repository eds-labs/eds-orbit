import { z } from "zod";

export const partnerIdentityKind = z.enum(["business", "person"]);
export const partnerProfileQuery = z
  .strictObject({
    q: z
      .string()
      .trim()
      .max(160)
      .refine((value) => !value.includes("\0"))
      .default(""),
    partnerId: z.uuid().optional(),
  })
  .refine(({ q, partnerId }) => Boolean(q || partnerId));
export const partnerProfileSummary = z.strictObject({
  id: z.uuid(),
  number: z.int().positive(),
  formattedNumber: z.string().nullable(),
  legacyNumber: z.string().nullable(),
  active: z.boolean(),
});
export const partnerProfileChoices = z.strictObject({
  items: z.array(
    z.strictObject({
      id: z.uuid(),
      name: z.string(),
      kind: partnerIdentityKind.nullable(),
      blocked: z.boolean(),
      exactMatch: z.boolean(),
      profile: partnerProfileSummary.nullable(),
    }),
  ),
});

export type PartnerProfileChoice = z.output<
  typeof partnerProfileChoices
>["items"][number];
