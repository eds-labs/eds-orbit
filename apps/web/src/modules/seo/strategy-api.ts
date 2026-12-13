import { seoPath, websitePath } from "./api";

export const strategyPath = (projectId: string, suffix = "") =>
  seoPath(projectId, `/strategy${suffix}`);

export const siteStrategyPath = (
  projectId: string,
  websiteId: string,
  suffix = "",
) => seoPath(projectId, `${websitePath(websiteId)}/strategy${suffix}`);

export const seoAnalyticsPath = (
  projectId: string,
  websiteId: string,
  suffix = "",
) => seoPath(projectId, `${websitePath(websiteId)}/analytics${suffix}`);

export const professionalMetrics = ["visibility", "rank", "top10"] as const;
export const advancedMetrics = [
  "referring_domains",
  "ai_citation_share",
] as const;
export const metrics = [
  "organic_clicks",
  "organic_impressions",
  ...professionalMetrics,
  "registration",
  "download_click",
  "sale",
  "subscription",
  "business_goal",
  "free_tool",
  "conversion_rate",
  ...advancedMetrics,
] as const;
export type StrategyMetric = (typeof metrics)[number];

export const scopes = [
  "project",
  "website",
  "market",
  "keyword",
  "cluster",
  "landing_page",
] as const;
export type StrategyScope = (typeof scopes)[number];

export const conversionMetrics = [
  "registration",
  "download_click",
  "sale",
  "subscription",
  "business_goal",
  "free_tool",
] as const;
export type ConversionCategory = (typeof conversionMetrics)[number];

export type ConversionMapping = {
  id: string;
  externalGoalId: string;
  label: string;
  category: ConversionCategory;
  entryUrl: string | null;
};

export type StrategyGoal = {
  id: string;
  title: string;
  metric: StrategyMetric;
  scopeKind: StrategyScope;
  websiteId: string | null;
  keywordId: string | null;
  clusterId: string | null;
  marketKey: string | null;
  landingUrl: string | null;
  conversionMappingId: string | null;
  geoPromptId?: string | null;
  ownerUserId: string;
  status: "active" | "archived";
  startDate: string;
  endDate: string;
  baseline: number;
  target: number;
  currentValue: number | null;
  progress: number | null;
  quality: "ready" | "limited" | "unavailable";
  evidence?: { source: string; asOf: string | null };
};

export const measureKinds = [
  "content_new",
  "content_refresh",
  "technical",
  "metadata",
  "internal_links",
  "other",
] as const;
export const measureStatuses = [
  "proposed",
  "planned",
  "in_progress",
  "implemented",
  "evaluated",
] as const;
export type Measure = {
  id: string;
  title: string;
  websiteId: string;
  kind: (typeof measureKinds)[number];
  status: (typeof measureStatuses)[number];
  ownerUserId: string;
  description: string | null;
  landingUrl: string | null;
  keywordId: string | null;
  recommendationId: string | null;
  expectedEffect: string | null;
  taskId: string | null;
  implementedAt: string | null;
  events?: {
    id: string;
    kind: string;
    actorId: string | null;
    createdAt: string;
    evidence: unknown;
  }[];
};

export type MeasureTask = {
  actionRequestId: string | null;
  taskId: string | null;
  status: "pending" | "linked";
};

export const automationKinds = [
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
] as const;
export type AutomationKind = (typeof automationKinds)[number];
export type SeoAutomation = {
  id: string;
  websiteId: string;
  kind: AutomationKind;
  enabled: boolean;
  intervalHours: number;
  minimumImpact: number | null;
  notification: boolean;
  nextRunAt: string | null;
  lastError: string | null;
};
export type StrategyReport = {
  id: string;
  websiteId: string;
  kind: AutomationKind;
  slotAt: string;
  generatedAt: string;
  quality: "ready" | "limited" | "unavailable";
  evidence: {
    asOf: string | null;
    items: { label: string; value: number | null }[];
  };
};
