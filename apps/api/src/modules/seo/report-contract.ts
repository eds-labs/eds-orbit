import { z } from "zod";
import { seoRecommendationStatus } from "./intelligence-contract.ts";
import { seoDimension, seoProviderId } from "./contract.ts";

export const seoReportKinds = [
  "overview",
  "search_performance",
  "keywords",
  "pages",
  "countries",
  "devices",
  "indexing",
  "sitemaps",
  "audit",
  "recommendations",
  "integrations_get",
] as const;
export type SeoReportKind = (typeof seoReportKinds)[number];
export const SEO_RETRIEVED_ROWS = 1000;
const day = 86_400_000;
const validRange = (start: string, end: string) => {
  const days = (Date.parse(end) - Date.parse(start)) / day;
  return days >= 0 && days < 90;
};

/** projectId belongs to the platform's authenticated project argument, never this schema. */
export const seoReportInput = z
  .strictObject({
    websiteId: z.uuid().optional(),
    provider: seoProviderId.default("google-search-console"),
    startDate: z.iso.date().optional(),
    endDate: z.iso.date().optional(),
    preset: z.union([z.literal(7), z.literal(28), z.literal(90)]).default(28),
    compareStartDate: z.iso.date().optional(),
    compareEndDate: z.iso.date().optional(),
    comparePrevious: z.boolean().default(false),
    searchType: z
      .enum(["web", "image", "video", "news", "discover", "googleNews"])
      .default("web"),
    country: z
      .string()
      .regex(/^[a-zA-Z]{3}$/)
      .optional(),
    device: z.enum(["DESKTOP", "MOBILE", "TABLET"]).optional(),
    query: z.string().min(1).max(1024).optional(),
    page: z.string().url().max(2048).optional(),
    dimension: seoDimension.optional(),
    sortBy: z
      .enum([
        "clicks",
        "impressions",
        "ctr",
        "position",
        "key",
        "clicksChange",
        "impressionsChange",
        "positionChange",
      ])
      .default("clicks"),
    sortOrder: z.enum(["asc", "desc"]).default("desc"),
    limit: z.int().min(1).max(100).default(100),
    cursor: z.string().min(1).max(2048).optional(),
    includeMatomo: z.boolean().default(false),
    source: z.enum(["live", "persisted", "auto"]).optional(),
    recommendationStatus: seoRecommendationStatus.optional(),
    priority: z.enum(["critical", "high", "medium", "low"]).optional(),
    category: z.string().min(1).max(60).optional(),
    severity: z.enum(["error", "warning", "info"]).optional(),
  })
  .superRefine((input, ctx) => {
    const issue = (message: string) =>
      ctx.addIssue({ code: "custom", message });
    if (Boolean(input.startDate) !== Boolean(input.endDate))
      issue("SEO_DATE_PAIR_REQUIRED");
    if (
      input.startDate &&
      input.endDate &&
      !validRange(input.startDate, input.endDate)
    )
      issue("SEO_DATE_RANGE_INVALID");
    if (Boolean(input.compareStartDate) !== Boolean(input.compareEndDate))
      issue("SEO_COMPARE_DATE_PAIR_REQUIRED");
    if (
      input.compareStartDate &&
      input.compareEndDate &&
      !validRange(input.compareStartDate, input.compareEndDate)
    )
      issue("SEO_COMPARE_DATE_RANGE_INVALID");
    if (input.comparePrevious && input.compareStartDate)
      issue("SEO_COMPARE_MODE_CONFLICT");
    if (
      input.sortBy.endsWith("Change") &&
      !(input.comparePrevious || input.compareStartDate)
    )
      issue("SEO_COMPARISON_REQUIRED");
  });
export type SeoReportInput = z.infer<typeof seoReportInput>;
export const seoPeriod = z.strictObject({
  startDate: z.iso.date(),
  endDate: z.iso.date(),
});
export type SeoPeriod = z.infer<typeof seoPeriod>;

/** Presets end yesterday in Search Console's Pacific Time reporting calendar. */
export function resolveSeoPeriods(input: SeoReportInput, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  const today = `${part("year")}-${part("month")}-${part("day")}`;
  const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const endDate = input.endDate ?? date(Date.parse(today) - day);
  const startDate =
    input.startDate ?? date(Date.parse(endDate) - (input.preset - 1) * day);
  const period = { startDate, endDate };
  const comparisonPeriod =
    input.compareStartDate && input.compareEndDate
      ? { startDate: input.compareStartDate, endDate: input.compareEndDate }
      : input.comparePrevious
        ? {
            startDate: date(
              Date.parse(startDate) -
                (Date.parse(endDate) - Date.parse(startDate) + day),
            ),
            endDate: date(Date.parse(startDate) - day),
          }
        : null;
  return { period, comparisonPeriod };
}

const nullableNumber = z.number().finite().nullable();
export const seoMetrics = z.strictObject({
  clicks: nullableNumber,
  impressions: nullableNumber,
  ctr: nullableNumber,
  position: nullableNumber,
});
export type SeoMetrics = z.infer<typeof seoMetrics>;
export const seoReportRow = seoMetrics.extend({
  keys: z.array(z.string()),
  comparison: seoMetrics.nullable(),
  change: seoMetrics.nullable(),
  signals: z.array(
    z.enum([
      "rising_clicks",
      "falling_clicks",
      "improving_position",
      "declining_position",
      "high_impressions_low_ctr",
    ]),
  ),
});
const matomoMetrics = z.strictObject({
  organicVisitors: nullableNumber,
  pageViews: nullableNumber,
  averageVisitDuration: nullableNumber,
  bounceRate: nullableNumber,
  conversions: nullableNumber,
  sessions: nullableNumber,
  organicVisits: nullableNumber.optional(),
  organicConversionRate: nullableNumber.optional(),
});
export const seoMatomoSummary = z.strictObject({
  source: z.literal("matomo"),
  state: z
    .enum([
      "unconfigured",
      "auth_error",
      "permission_denied",
      "not_imported",
      "partial",
      "no_traffic",
      "stale",
      "complete",
    ])
    .optional(),
  searchEngines: z
    .array(z.strictObject({ name: z.string(), sessions: z.number() }))
    .optional(),
  coverage: z
    .strictObject({
      expectedDays: z.int().nonnegative(),
      importedDays: z.int().nonnegative(),
      missingDays: z.array(z.iso.date()),
    })
    .optional(),
  available: z.boolean(),
  metrics: matomoMetrics,
  groups: z.array(
    z.strictObject({
      siteId: nullableNumber,
      report: z.string(),
      timezone: z.string().nullable(),
      sessions: nullableNumber,
      pageViews: nullableNumber,
      conversions: nullableNumber,
      days: z.number(),
      complete: z.boolean(),
      lastSyncedAt: z.string().nullable(),
    }),
  ),
  landingPages: z.array(
    z.strictObject({ page: z.string(), sessions: nullableNumber }),
  ),
  dataThrough: z.string().nullable(),
  lastSyncedAt: z.string().nullable(),
  warnings: z.array(z.string()),
});

export const seoReportOutput = z.strictObject({
  schemaVersion: z.literal(1),
  projectId: z.uuid(),
  report: z.enum(seoReportKinds),
  provider: seoProviderId,
  websiteId: z.uuid().nullable(),
  propertyId: z.string().nullable(),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  dimension: seoDimension.nullable(),
  period: seoPeriod,
  comparisonPeriod: seoPeriod.nullable(),
  metrics: seoMetrics.nullable(),
  comparisonMetrics: seoMetrics.nullable(),
  partialMetrics: seoMetrics.nullable().optional(),
  comparisonPartialMetrics: seoMetrics.nullable().optional(),
  rows: z.array(seoReportRow),
  pagination: z.strictObject({
    limit: z.int(),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    retrievedRows: z.int(),
    sortBy: z.string(),
    sortOrder: z.enum(["asc", "desc"]),
    sortScope: z.literal("retrieved_rows"),
  }),
  freshness: z.strictObject({
    queriedAt: z.string(),
    fetchedAt: z.string().nullable(),
    dataThrough: z.string().nullable(),
    lastSyncedAt: z.string().nullable(),
    cached: z.boolean(),
    source: z.enum(["live", "persisted", "cache"]).optional(),
    stale: z.boolean().optional(),
  }),
  completeness: z.strictObject({
    state: z.enum(["partial", "unavailable", "not_applicable"]),
    reasons: z.array(z.string()),
    coveredPeriod: seoPeriod.nullable().optional(),
    comparisonCoveredPeriod: seoPeriod.nullable().optional(),
    observedDayCoverage: z.enum(["complete", "partial", "empty"]).optional(),
    comparisonObservedDayCoverage: z
      .enum(["complete", "partial", "empty"])
      .optional(),
    missingDays: z.array(z.iso.date()).optional(),
    comparisonMissingDays: z.array(z.iso.date()).optional(),
  }),
  warnings: z.array(z.string()),
  status: z.enum(["ok", "partial", "unavailable"]),
  error: z
    .strictObject({ code: z.string(), retryable: z.boolean() })
    .nullable(),
  data: z.strictObject({
    sitemaps: z
      .array(
        z.strictObject({
          path: z.string(),
          lastSubmitted: z.string().nullable(),
          lastDownloaded: z.string().nullable(),
          isPending: z.boolean().nullable(),
          isSitemapsIndex: z.boolean().nullable(),
          type: z.string().nullable(),
          warnings: nullableNumber,
          errors: nullableNumber,
          contents: z.array(
            z.strictObject({
              type: z.string().nullable(),
              submitted: nullableNumber,
              indexed: nullableNumber,
            }),
          ),
        }),
      )
      .optional(),
    inspection: z
      .strictObject({
        url: z.string(),
        verdict: z.string().nullable(),
        coverageState: z.string().nullable(),
        robotsTxtState: z.string().nullable(),
        indexingState: z.string().nullable(),
        pageFetchState: z.string().nullable(),
        lastCrawlTime: z.string().nullable(),
        googleCanonical: z.string().nullable(),
        userCanonical: z.string().nullable(),
        crawledAs: z.string().nullable(),
        sitemap: z.array(z.string()),
        referringUrls: z.array(z.string()),
      })
      .optional(),
    integrations: z
      .array(
        z.strictObject({
          provider: seoProviderId,
          appReady: z.boolean(),
          configuredConnections: z.int(),
          availableConnections: z.int(),
          websiteBindings: z.array(
            z.strictObject({
              websiteId: z.uuid(),
              propertyId: z.string(),
              available: z.boolean(),
            }),
          ),
          verification: z.literal("configuration_only"),
        }),
      )
      .optional(),
    matomo: seoMatomoSummary.optional(),
    matomoComparison: seoMatomoSummary.optional(),
    matomoLandingPageMatches: z
      .array(
        z.strictObject({
          page: z.string(),
          googleClicks: nullableNumber,
          matomoVisits: nullableNumber,
        }),
      )
      .optional(),
    records: z.array(z.record(z.string(), z.unknown())).optional(),
    lastAnalysisAt: z.string().nullable().optional(),
    auditCoverage: z.enum(["complete", "partial", "unavailable"]).optional(),
  }),
});
export type SeoReportOutput = z.infer<typeof seoReportOutput>;
