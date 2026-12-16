import { z } from "zod";
import { websiteAnalyticsBinding } from "../../platform/analytics/providers.ts";
import { seoRecommendationThresholds } from "./recommendation-rules.ts";

export const analyticsBinding = z.strictObject({
  connectionId: z.uuid(),
  siteId: z.int().positive(),
});

const settingsFields = z.strictObject({
  retentionDays: z.int().min(30).max(488),
  keywordRetentionDays: z.int().min(0).max(90),
  dailySync: z.boolean(),
  recommendationIntervalDays: z.int().min(0).max(30),
  weeklyReport: z.boolean(),
  monthlyReport: z.boolean(),
  notifyRankingLoss: z.boolean(),
  notifyCriticalAudit: z.boolean(),
  crawlEnabled: z.boolean(),
  crawlMaxPages: z.int().min(1).max(30),
  crawlMaxDepth: z.int().min(0).max(3),
  matomo: analyticsBinding.nullable(),
  analytics: websiteAnalyticsBinding.nullable(),
  cmsSiteId: z.uuid().nullable(),
  thresholds: seoRecommendationThresholds.partial(),
});

const defaults = {
  retentionDays: 180,
  keywordRetentionDays: 0,
  dailySync: false,
  recommendationIntervalDays: 0,
  weeklyReport: false,
  monthlyReport: false,
  notifyRankingLoss: false,
  notifyCriticalAudit: false,
  crawlEnabled: false,
  crawlMaxPages: 15,
  crawlMaxDepth: 2,
  matomo: null,
  analytics: null,
  cmsSiteId: null,
  thresholds: {},
} satisfies z.output<typeof settingsFields>;

export const seoSettingsPatch = settingsFields.partial();
export const seoSettings = seoSettingsPatch.transform((fields) => ({
  ...defaults,
  ...fields,
}));
export type SeoSettings = z.infer<typeof seoSettings>;

export const seoRecommendationStatus = z.enum([
  "open",
  "accepted",
  "in_progress",
  "resolved",
  "dismissed",
]);
export const seoRunKind = z.enum([
  "sync",
  "audit",
  "recommendations",
  "report",
]);
export const seoRunInput = z.strictObject({
  action: seoRunKind,
  historyDays: z.int().min(7).max(488).optional(),
  idempotencyKey: z.uuid().optional(),
});
export const seoActionInput = z.union([
  seoRunInput,
  z.strictObject({ action: z.literal("cancel"), id: z.uuid() }),
  z.strictObject({
    action: z.literal("recommendation_update"),
    id: z.uuid(),
    status: seoRecommendationStatus,
  }),
  z.strictObject({
    action: z.literal("task_propose"),
    id: z.uuid(),
    auditRunId: z.uuid().optional(),
  }),
]);
export const seoHistoryQuery = z.object({
  limit: z.coerce.number().int().min(1).max(30).default(10),
  cursor: z.uuid().optional(),
});
