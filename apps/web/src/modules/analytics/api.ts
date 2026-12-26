import type { Locale } from "@/lib/i18n";
import { analyticsText } from "./labels";

export type AnalyticsTestKind = "development" | "test" | "internal";

export type AnalyticsSite = {
  id: string;
  name: string;
  kind: "website" | "app";
  trackingId: string;
  trafficClass?: "measurement" | "test";
  testKind?: AnalyticsTestKind;
  measurementSiteId?: string;
  allowedOrigins: string[];
  timezone: string;
  enabled: boolean;
  consentRequired: boolean;
  retentionDays: number;
  version: number;
  sync: {
    state: "pending" | "synced" | "error";
    lastSyncedAt: string | null;
    error: string | null;
    /** Expected refresh deadline, not a capture expiration time. */
    validUntil: string | null;
  };
  serverCredentialConfigured: boolean;
};
export type AnalyticsSites = {
  sites: AnalyticsSite[];
  canManage: boolean;
  collectorUrl: string | null;
};
export function measurementSite(sites: AnalyticsSite[] | undefined) {
  return sites?.find((site) => site.trafficClass !== "test");
}
export function analyticsSiteLabel(site: AnalyticsSite, locale: Locale) {
  if (site.trafficClass !== "test") return site.name;
  return `${site.name} · ${analyticsText(locale).testKinds[site.testKind ?? "test"]}`;
}
export type TrackingCode = {
  trackingId: string;
  collectorUrl: string | null;
  sdkUrl: string | null;
  example: string;
  consentRequired: boolean;
};
export const analyticsPath = (projectId: string, suffix = "") =>
  `/projects/${encodeURIComponent(projectId)}/analytics${suffix}`;
export const sitePath = (projectId: string, siteId: string, suffix = "") =>
  analyticsPath(projectId, `/sites/${encodeURIComponent(siteId)}${suffix}`);
export function parseOrigins(value: string) {
  return [
    ...new Set(
      value
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
}
export function validOrigins(origins: readonly string[]) {
  return (
    origins.length > 0 &&
    origins.length <= 20 &&
    origins.every((origin) => {
      try {
        const url = new URL(origin);
        return (
          origin.length <= 512 &&
          /^https?:$/.test(url.protocol) &&
          url.origin === origin
        );
      } catch {
        return false;
      }
    })
  );
}
export function dateLabel(value: string | null, locale: string) {
  return value
    ? new Date(value).toLocaleString(locale === "de" ? "de-DE" : "en-GB")
    : "—";
}
