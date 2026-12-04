import { z } from "zod";

export const partnerNumberingFormat = z.strictObject({
  prefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^([A-Z][A-Z0-9]{0,11})?$/),
  width: z.int().min(1).max(12),
});

const databasePositiveInteger = z.int().positive().max(2_147_483_647);

export const partnerNumberingSettings = partnerNumberingFormat.extend({
  version: databasePositiveInteger,
});

const profileNumber = databasePositiveInteger;
export const legacyPartnerNumber = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_./ -]{0,79}$/);

const legacyLookup = z.strictObject({
  profileNumber,
  legacyNumber: legacyPartnerNumber,
});

export const partnerLegacyPreview = z.strictObject({
  entries: z.array(legacyLookup).min(1).max(100),
});

export const partnerLegacyApply = z.strictObject({
  confirmed: z.literal(true),
  entries: z
    .array(
      legacyLookup.extend({
        profileId: z.uuid(),
        version: databasePositiveInteger,
      }),
    )
    .min(1)
    .max(100),
});

const previewRow = legacyLookup.extend({
  profileId: z.uuid().nullable(),
  displayNumber: z.string().nullable(),
  version: databasePositiveInteger.nullable(),
  status: z.enum([
    "ready",
    "applied",
    "unchanged",
    "missing",
    "duplicate_profile",
    "duplicate_number",
    "assigned",
    "version_conflict",
  ]),
});
export const partnerLegacyResult = z.strictObject({
  rows: z.array(previewRow).max(100),
});

export type PartnerNumberingSettings = z.output<
  typeof partnerNumberingSettings
>;
export type PartnerLegacyResult = z.output<typeof partnerLegacyResult>;
export type PartnerLegacyPreview = z.output<typeof partnerLegacyPreview>;
export type PartnerLegacyApply = z.output<typeof partnerLegacyApply>;
