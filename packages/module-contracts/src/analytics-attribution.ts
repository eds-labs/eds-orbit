import { z } from "zod";
import { campaignChannels } from "./analytics-campaigns.ts";

export const attributionMetricDefinition = "orbit-attribution-v1" as const;
export const attributionModels = [
  "session_source",
  "first_touch",
  "last_non_direct",
] as const;
export const attributionDimensions = [
  "campaign",
  "source",
  "country",
  "region",
] as const;
export const attributionChannels = [...campaignChannels, "direct"] as const;
export const attributionLookbackDays = 30 as const;
export const attributionInternalHostsSchema = z
  .array(
    z
      .string()
      .max(253)
      .refine((host) => {
        try {
          return (
            !host.endsWith(".") && new URL(`https://${host}/`).hostname === host
          );
        } catch {
          return false;
        }
      }, "CANONICAL_ATTRIBUTION_HOST_REQUIRED"),
  )
  .max(50)
  .default([]);
export const exactAttributionAmountSchema = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/),
  amountMinor: z.string().regex(/^\d+$/),
  minorUnitExponent: z.int().min(0).max(4),
});
const count = z.int().nonnegative();
const nullableCount = count.nullable();
export const analyticsAttributionRowSchema = z.strictObject({
  key: z.string(),
  label: z.string(),
  campaignId: z.uuid().nullable(),
  channel: z.enum(attributionChannels).nullable(),
  platform: z.string().nullable(),
  visitors: nullableCount,
  sessions: nullableCount,
  pageviews: nullableCount,
  events: nullableCount,
  microConversions: nullableCount,
  macroConversions: nullableCount,
  macroEligibleSessions: nullableCount,
  macroConvertedSessions: nullableCount,
  macroConversionRate: z.number().min(0).max(1).nullable(),
  grossPaidByCurrency: z.array(exactAttributionAmountSchema),
});
export const analyticsAttributionQueryFields = z.strictObject({
  metricDefinition: z.literal(attributionMetricDefinition).optional(),
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  model: z.enum(attributionModels).optional(),
  dimension: z.enum(attributionDimensions).optional(),
  source: z.enum(attributionChannels).optional(),
  campaignId: z.uuid().optional(),
  macroGoalId: z.uuid().optional(),
  page: z
    .url()
    .max(2048)
    .refine((value) => {
      try {
        const url = new URL(value);
        return (
          ["http:", "https:"].includes(url.protocol) &&
          value === url.origin + url.pathname
        );
      } catch {
        return false;
      }
    }, "CANONICAL_ATTRIBUTION_PAGE_REQUIRED")
    .optional(),
  limit: z.int().min(1).max(200).optional(),
  offset: z.int().min(0).max(10000).optional(),
});
export const analyticsAttributionReportSchema = z.strictObject({
  source: z.literal("orbit-native"),
  metricDefinition: z.literal(attributionMetricDefinition),
  model: z.enum(attributionModels),
  dimension: z.enum(attributionDimensions),
  campaignId: z.uuid().nullable(),
  macroGoalId: z.uuid().nullable(),
  page: z.string().nullable(),
  sourceFilter: z.enum(attributionChannels).nullable(),
  lookbackDays: z.int().positive().max(attributionLookbackDays),
  period: z.strictObject({
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    timezone: z.string(),
  }),
  dataThrough: z.iso.datetime().nullable(),
  quality: z.strictObject({
    status: z.enum(["observed", "partial", "empty"]),
    reasons: z.array(z.string()),
    observedEvents: count,
    historicalBrowserEvents: count,
    unknownAcquisitionEvents: count,
    unknownIdentityEvents: count,
    ambiguousIdentityEvents: count,
    unknownCampaignEntries: count,
    invalidCampaignEntries: count,
    unknownGeographyEvents: count.nullable(),
    samePeriodConfirmedAcquisition: z.boolean().nullable(),
    paidRevenueComplete: z.boolean().nullable(),
    lateArrivalWindowOpen: z.boolean(),
    macroGoalConfigured: z.boolean().nullable(),
    unattributedConfirmedOutcomes: count,
    pendingEvents: count,
    quarantinedEvents: count,
    pendingMaterializations: count,
  }),
  rows: z.array(analyticsAttributionRowSchema),
  totalRows: count,
});
export const analyticsSiteAttributionReportSchema =
  analyticsAttributionReportSchema.extend({
    site: z.strictObject({
      id: z.uuid(),
      name: z.string(),
      timezone: z.string(),
    }),
  });
export type AnalyticsAttributionRow = z.output<
  typeof analyticsAttributionRowSchema
>;
export type AnalyticsAttributionReport = z.output<
  typeof analyticsAttributionReportSchema
>;
export type AnalyticsSiteAttributionReport = z.output<
  typeof analyticsSiteAttributionReportSchema
>;
export type AttributionChannel = (typeof attributionChannels)[number];
