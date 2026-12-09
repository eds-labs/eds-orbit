import { z } from "zod";

export const crmPartnerContactKinds = [
  "general",
  "contact",
  "sales",
  "purchasing",
  "accounting",
  "inside_sales",
  "support",
] as const;

export const crmPartnerContactChannels = ["email", "phone", "mobile"] as const;
export type CrmPartnerContactChannel =
  (typeof crmPartnerContactChannels)[number];

export const crmPartnerContactIdentityKeys = [
  "name",
  "firstName",
  "lastName",
  ...crmPartnerContactChannels,
] as const;

const optionalText = (limit: number) =>
  z.string().trim().min(1).max(limit).nullable().optional();

export const crmPartnerContactFields = z.strictObject({
  kind: z.enum(crmPartnerContactKinds),
  name: optionalText(160),
  salutation: optionalText(40),
  title: optionalText(60),
  firstName: optionalText(80),
  lastName: optionalText(100),
  department: optionalText(100),
  jobTitle: optionalText(100),
  email: z.email().max(254).nullable().optional(),
  phone: optionalText(50),
  mobile: optionalText(50),
  preferred: z.boolean(),
  preferredChannel: z.enum(crmPartnerContactChannels).nullable().optional(),
});

type ContactFields = z.infer<typeof crmPartnerContactFields>;

export function crmPartnerContactHasIdentity(
  contact: Pick<ContactFields, (typeof crmPartnerContactIdentityKeys)[number]>,
) {
  return crmPartnerContactIdentityKeys.some((key) => Boolean(contact[key]));
}

export function crmPartnerContactMissingPreferredChannel(
  contact: Pick<ContactFields, CrmPartnerContactChannel | "preferredChannel">,
) {
  const channel = contact.preferredChannel;
  return channel && !contact[channel] ? channel : null;
}

export const crmPartnerContactValue = crmPartnerContactFields
  .refine(crmPartnerContactHasIdentity, "Contact identity required")
  .refine(
    (contact) => !crmPartnerContactMissingPreferredChannel(contact),
    "Preferred channel requires matching contact data",
  );
