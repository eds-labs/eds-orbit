import { z } from "zod";
import {
  campaignChannels,
  campaignObservationSchema,
  type CampaignObservation,
} from "../../module-contracts/src/analytics-campaigns.ts";
import type { AnalyticsSite, SanitizedEvent } from "./index.ts";

export const attributionObservationVersion = z.literal(1).optional();
export const campaignEvidenceSchema = z.enum(["matched", "unknown", "invalid"]);
export const acquisitionSchema = z.strictObject({
  channel: z.enum([...campaignChannels, "direct"]),
  platform: z.string().max(40).optional(),
});
type Acquisition = z.output<typeof acquisitionSchema>;

function normalizedHostname(value: string) {
  return new URL(value).hostname.replace(/\.$/, "");
}

const searchPlatforms: Record<string, RegExp> = {
  google: /(^|\.)google\.(com|de|at|ch|fr|es|it|co\.uk|ca|com\.au|co\.jp)$/,
  bing: /(^|\.)bing\.com$/,
  duckduckgo: /(^|\.)duckduckgo\.com$/,
  yahoo: /(^|\.)search\.yahoo\.com$/,
  ecosia: /(^|\.)ecosia\.org$/,
  brave: /(^|\.)search\.brave\.com$/,
  baidu: /(^|\.)baidu\.com$/,
  yandex: /(^|\.)yandex\.(ru|com)$/,
};
const socialPlatforms: Record<string, RegExp> = {
  facebook: /(^|\.)(facebook\.com|fb\.com)$/,
  instagram: /(^|\.)instagram\.com$/,
  linkedin: /(^|\.)linkedin\.com$/,
  x: /(^|\.)(twitter\.com|x\.com|t\.co)$/,
  pinterest: /(^|\.)pinterest\.(com|de)$/,
  youtube: /(^|\.)(youtube\.com|youtu\.be)$/,
  tiktok: /(^|\.)tiktok\.com$/,
  reddit: /(^|\.)reddit\.com$/,
  mastodon: /(^|\.)mastodon\.social$/,
  bluesky: /(^|\.)bsky\.app$/,
};
function platform(host: string, rules: Record<string, RegExp>) {
  return Object.entries(rules).find(([, pattern]) => pattern.test(host))?.[0];
}

const knownMedia: Record<string, Acquisition["channel"]> = {
  organic: "organic_search",
  cpc: "paid_search",
  ppc: "paid_search",
  paidsearch: "paid_search",
  "paid-search": "paid_search",
  paid_social: "paid_social",
  paidsocial: "paid_social",
  "paid-social": "paid_social",
  display: "paid_other",
  email: "email",
  newsletter: "email",
  social: "social",
  organic_social: "social",
  "social-network": "social",
};

function verifiedCampaign(site: AnalyticsSite, event: SanitizedEvent) {
  if (!event.campaignV2) return undefined;
  const entry = site.campaignCatalog?.find(
    ({ id }) => id === event.campaignV2?.id,
  );
  if (!entry || entry.landing !== event.url) return undefined;
  const observation = campaignObservationSchema.parse(
    Object.fromEntries(
      Object.entries(entry).filter(([key]) =>
        Object.hasOwn(campaignObservationSchema.shape, key),
      ),
    ),
  );
  const submitted = campaignObservationSchema.parse(event.campaignV2);
  return Object.entries(submitted).every(
    ([key, value]) => observation[key as keyof CampaignObservation] === value,
  )
    ? submitted
    : undefined;
}

/** Snapshot verified evidence once. Later configuration changes cannot relabel stored contacts. */
export function enrichAttribution(site: AnalyticsSite, event: SanitizedEvent) {
  if (!event.attributionEntry) return event;
  const host = event.referrer ? normalizedHostname(event.referrer) : undefined;
  const internal =
    host !== undefined &&
    (host === normalizedHostname(event.url) ||
      site.allowedOrigins.some(
        (origin) => host === normalizedHostname(origin),
      ) ||
      site.attributionInternalHosts?.includes(host));
  const { campaignV2: submitted, ...rest } = event;
  const campaignV2 = internal ? undefined : verifiedCampaign(site, event);
  const campaignEvidence = internal
    ? undefined
    : submitted && !campaignV2
      ? "unknown"
      : event.campaignEvidence;
  const search = host ? platform(host, searchPlatforms) : undefined;
  const social = host ? platform(host, socialPlatforms) : undefined;
  const medium = event.campaign?.medium?.toLowerCase();
  const declared =
    !campaignEvidence && medium && Object.hasOwn(knownMedia, medium)
      ? knownMedia[medium]
      : undefined;
  let acquisition: Acquisition | undefined;
  if (!internal) {
    if (campaignV2) acquisition = { channel: campaignV2.channel };
    else if (declared)
      acquisition = { channel: declared, platform: search ?? social };
    else if (search)
      acquisition = { channel: "organic_search", platform: search };
    else if (social) acquisition = { channel: "social", platform: social };
    else if (host) acquisition = { channel: "referral" };
    else if (!campaignEvidence && !event.campaign)
      acquisition = { channel: "direct" };
  }
  return {
    ...rest,
    campaignV2,
    campaignEvidence,
    attributionAcquisition: acquisition,
  };
}
