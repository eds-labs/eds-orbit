import {
  seoCapabilityTier,
  type SeoTier,
} from "../../../../../packages/module-contracts/src/seo-license.ts";
import type { Entitlements } from "../../platform/entitlements/entitlements.ts";
import { DomainError } from "../../shared.ts";

export type { SeoTier } from "../../../../../packages/module-contracts/src/seo-license.ts";

export function seoLicense(entitlements: Entitlements) {
  const tier = seoCapabilityTier(
    entitlements.license?.mode,
    entitlements.features,
  );
  const advanced = tier === "advanced";
  const professional = tier !== "basic";
  const configured = entitlements.limits;
  return {
    tier,
    professional,
    advanced,
    limits: {
      websites: entitlements.seoWebsitesMax,
      keywords: configured?.seoKeywordsMax ?? null,
      trackedKeywords: configured?.seoTrackedKeywordsMax ?? null,
      minTrackingIntervalHours: configured?.seoMinTrackingIntervalHours ?? null,
      competitors: configured?.seoCompetitorsMax ?? null,
      providerMonthlyMicros: configured?.seoProviderMonthlyMicros ?? null,
      geoSamplesPerMonth: configured?.seoGeoSamplesPerMonth ?? null,
      retentionDays: configured?.seoRetentionDays ?? null,
    },
  };
}

export function assertSeoTier(entitlements: Entitlements, tier: SeoTier) {
  const license = seoLicense(entitlements);
  if (tier !== "basic" && !license[tier])
    throw new DomainError("SEO_CAPABILITY_ENTITLEMENT_REQUIRED", 403);
  return license;
}

export function assertSeoCapacity(
  limit: number | null,
  existing: number,
  addition = 1,
) {
  if (limit !== null && existing + addition > limit)
    throw new DomainError("SEO_LICENSE_LIMIT", 409);
}

export function researchEvidenceDays(
  entitlements: Entitlements,
  fallback = 30,
) {
  return Math.min(
    fallback,
    seoLicense(entitlements).limits.retentionDays ?? fallback,
  );
}
