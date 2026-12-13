import { z } from "zod";
import {
  advancedSeoMetrics,
  isAdvancedSeoMetric,
} from "./advanced-contract.ts";
import { seoConversionCategories } from "./strategy-analytics-contract.ts";

export const strategyBase = "/api/projects/:projectId/seo/strategy";
const title = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\p{C}]+$/u);
const userId = z.string().trim().min(1).max(200);
const url = z
  .string()
  .max(2048)
  .refine((value) => URL.canParse(value));
const id = z.uuid();
const date = z.iso.date();
const value = z.number().min(0).max(1e12);

export const strategyMetric = z.enum([
  "organic_clicks",
  "organic_impressions",
  "visibility",
  "rank",
  "top10",
  ...seoConversionCategories,
  "conversion_rate",
  ...advancedSeoMetrics,
]);
export type StrategyMetric = z.output<typeof strategyMetric>;
export const rankStrategyMetrics = ["visibility", "rank", "top10"] as const;

export function isRankStrategyMetric(metric: string) {
  return rankStrategyMetrics.some((candidate) => candidate === metric);
}

export function strategyMetricTier(metric: string) {
  if (isAdvancedSeoMetric(metric)) return "advanced";
  return isRankStrategyMetric(metric) ? "professional" : "basic";
}
export const strategyScope = z.enum([
  "project",
  "website",
  "market",
  "keyword",
  "cluster",
  "landing_page",
]);
export const strategyTarget = z.strictObject({
  websiteId: id.optional(),
  keywordId: id.optional(),
  clusterId: id.optional(),
  marketKey: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z]{2}:[a-z]{2,3}(?:-[a-z]{2})?$/)
    .optional(),
  landingUrl: url.optional(),
  conversionMappingId: id.optional(),
  geoPromptId: id.optional(),
});
export const goalCreate = strategyTarget.extend({
  title,
  metric: strategyMetric,
  scopeKind: strategyScope,
  startDate: date,
  endDate: date,
  baseline: value,
  target: value,
  ownerUserId: userId.optional(),
});
export const goalPatch = z.strictObject({
  title: title.optional(),
  status: z.enum(["active", "archived"]).optional(),
  target: value.optional(),
  endDate: date.optional(),
  ownerUserId: userId.optional(),
});

export const measureStatus = z.enum([
  "proposed",
  "planned",
  "in_progress",
  "implemented",
  "evaluated",
]);
export const measureCreate = z.strictObject({
  websiteId: id,
  title,
  kind: z.enum([
    "content_new",
    "content_refresh",
    "technical",
    "metadata",
    "internal_links",
    "other",
  ]),
  description: z.string().trim().min(1).max(3000).optional(),
  landingUrl: url.optional(),
  keywordId: id.optional(),
  recommendationId: id.optional(),
  expectedEffect: z.string().trim().min(1).max(1000).optional(),
  ownerUserId: userId.optional(),
});
export const measurePatch = z.strictObject({
  status: measureStatus.exclude(["evaluated"]).optional(),
  taskId: id.optional(),
  ownerUserId: userId.optional(),
  implementedAt: z.iso.datetime().optional(),
});
export const assessmentInput = z.strictObject({
  metric: strategyMetric,
  beforeStart: date,
  beforeEnd: date,
  afterStart: date,
  afterEnd: date,
  conversionMappingId: id.optional(),
  geoPromptId: id.optional(),
});

export const automationKind = z.enum([
  "daily_summary",
  "weekly_report",
  "monthly_strategy",
  "rank_loss",
  "opportunity",
  "competitor",
  "technical",
  "content",
  "measure_followup",
  "advanced_insights",
]);
export const automationPut = z.strictObject({
  websiteId: id,
  kind: automationKind,
  enabled: z.boolean(),
  notification: z.boolean().default(false),
  minimumImpact: z.number().min(0).max(10_000).default(1),
  intervalHours: z.number().int().min(1).max(2160).optional(),
});

export const strategyList = z.strictObject({ websiteId: id.optional() });
export const strategyId = z.strictObject({ id });
export const dashboardQuery = z.strictObject({
  websiteId: id,
  period: z.enum(["7", "28", "90"]).default("28"),
});

export type GoalCreate = z.output<typeof goalCreate>;
export type GoalPatch = z.output<typeof goalPatch>;
export type MeasureCreate = z.output<typeof measureCreate>;
export type MeasurePatch = z.output<typeof measurePatch>;
export type AssessmentInput = z.output<typeof assessmentInput>;
export type AutomationPut = z.output<typeof automationPut>;
export type AutomationKind = z.output<typeof automationKind>;
export type StrategyList = z.output<typeof strategyList>;
