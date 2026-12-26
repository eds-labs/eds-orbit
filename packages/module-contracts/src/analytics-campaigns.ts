import { z } from "zod";

/** Public campaign codes identify a campaign, never a visitor or delivery. */
export const campaignUtmFields = {
  id: "utm_id",
  source: "utm_source",
  medium: "utm_medium",
  name: "utm_campaign",
  term: "utm_term",
  content: "utm_content",
  sourcePlatform: "utm_source_platform",
  creativeFormat: "utm_creative_format",
  marketingTactic: "utm_marketing_tactic",
} as const;

export const campaignChannels = [
  "organic_search", "paid_search", "paid_social", "paid_other", "social", "email", "referral",
] as const;
export const campaignChannelSchema = z.enum(campaignChannels);
export const campaignCodeSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/);
export const campaignTagsSchema = z.strictObject({
  id: z.uuid().regex(/^[0-9a-f-]+$/),
  source: campaignCodeSchema.optional(),
  medium: campaignCodeSchema.optional(),
  name: campaignCodeSchema.optional(),
  term: campaignCodeSchema.optional(),
  content: campaignCodeSchema.optional(),
  sourcePlatform: campaignCodeSchema.optional(),
  creativeFormat: campaignCodeSchema.optional(),
  marketingTactic: campaignCodeSchema.optional(),
});
export const legacyCampaignAliasSchema = z.string().regex(/^orbit-[a-f0-9]{20}$/);
export const campaignAliasSchema = campaignTagsSchema.omit({ id: true, name: true }).extend({
  alias: legacyCampaignAliasSchema,
  source: campaignCodeSchema,
  medium: campaignCodeSchema,
});
export const campaignObservationSchema = campaignTagsSchema.extend({ channel: campaignChannelSchema });
export const campaignLandingSchema = z.url().max(512).refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && value === url.origin + url.pathname;
  } catch {
    return false;
  }
}, "EXACT_CAMPAIGN_LANDING_REQUIRED");
export const campaignCatalogEntrySchema = campaignObservationSchema.extend({
  landing: campaignLandingSchema,
  legacyAliases: z.array(legacyCampaignAliasSchema).max(10).optional(),
});
export const campaignCatalogSchema = z.array(campaignCatalogEntrySchema).max(100).refine(
  (rows) => new Set(rows.map(({ id }) => id)).size === rows.length,
  "DUPLICATE_CAMPAIGN_ID",
).refine((rows) => {
  const aliases = rows.flatMap(({ legacyAliases }) => legacyAliases ?? []);
  return new Set(aliases).size === aliases.length;
}, "DUPLICATE_CAMPAIGN_ALIAS");

export type CampaignTags = z.output<typeof campaignTagsSchema>;
export type CampaignObservation = z.output<typeof campaignObservationSchema>;
export type CampaignCatalogEntry = z.output<typeof campaignCatalogEntrySchema>;
export type CampaignChannel = z.output<typeof campaignChannelSchema>;

const utmNames = Object.values(campaignUtmFields);
export function hasCampaignTags(params: URLSearchParams) {
  return utmNames.some((name) => [...params.keys()].some((key) => key.toLowerCase() === name));
}

export function taggedCampaignUrl(
  destination: URL,
  fields: Partial<Record<keyof typeof campaignUtmFields, string>>,
  replaceExisting = false,
) {
  if (!replaceExisting && hasCampaignTags(destination.searchParams)) return null;
  const url = new URL(destination);
  if (replaceExisting) {
    for (const key of [...url.searchParams.keys()]) {
      if (utmNames.some((name) => name === key.toLowerCase())) url.searchParams.delete(key);
    }
  }
  for (const key of Object.keys(campaignUtmFields) as Array<keyof typeof campaignUtmFields>) {
    const value = fields[key];
    if (value) url.searchParams.set(campaignUtmFields[key], value);
  }
  return url.href;
}
