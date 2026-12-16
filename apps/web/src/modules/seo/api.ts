import { collectionPath } from "@/lib/api";

export const seoPath = (projectId: string, suffix = "") =>
  collectionPath(projectId, `seo${suffix}`);
export const websitePath = (id: string) =>
  `/websites/${encodeURIComponent(id)}`;
export const providerPath = (id: string) =>
  `/providers/${encodeURIComponent(id)}`;
export const connectionPath = (providerId: string, connectionId: string) =>
  `${providerPath(providerId)}/connections/${encodeURIComponent(connectionId)}`;
export const propertyPath = (websiteId: string, providerId: string) =>
  `${websitePath(websiteId)}/properties/${encodeURIComponent(providerId)}`;

export type SeoConnection = {
  id: string;
  label: string;
  unavailable: boolean;
};
export type SeoProvider = {
  id: string;
  label: string;
  appReady: boolean;
  canConnect: boolean;
  connections: SeoConnection[];
};
export type SeoProperty = {
  provider: string;
  connectionId: string;
  propertyId: string;
};
export type SeoWebsite = {
  id: string;
  name: string;
  url: string;
  properties: SeoProperty[];
};
export type SeoOverview = {
  canManage: boolean;
  providers: SeoProvider[];
  websites: SeoWebsite[];
};
export const dimensions = [
  "date",
  "page",
  "query",
  "country",
  "device",
] as const;
export type Dimension = (typeof dimensions)[number];
export type ProviderProperty = { id: string; label: string };
export const maxReportDays = 90;
export const maxReportRows = 100;
const dayMs = 86_400_000;

export function initialRange(now = Date.now()) {
  const end = now - 3 * dayMs;
  const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { startDate: date(end - 27 * dayMs), endDate: date(end) };
}

export function validRange(startDate: string, endDate: string) {
  const start = Date.parse(startDate);
  const end = Date.parse(endDate);
  return (
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    end >= start &&
    end - start < maxReportDays * dayMs
  );
}

export type SeoPeriod = { startDate: string; endDate: string };
export type SeoMetrics = Record<
  "clicks" | "impressions" | "ctr" | "position",
  number | null
>;
export type SeoRow = SeoMetrics & {
  keys: string[];
  comparison: SeoMetrics | null;
  change: SeoMetrics | null;
  signals: string[];
};
export type SeoReportKind =
  | "overview"
  | "search_performance"
  | "keywords"
  | "pages"
  | "indexing"
  | "sitemaps"
  | "audit"
  | "recommendations";
export type SeoFreshness = {
  queriedAt: string;
  fetchedAt: string | null;
  dataThrough: string | null;
  lastSyncedAt: string | null;
  cached: boolean;
  stale?: boolean;
  source?: "live" | "persisted" | "cache";
};
export type SeoCompleteness = {
  state: "complete" | "partial" | "unavailable" | "not_applicable";
  reasons: string[];
  missingDays?: string[];
  comparisonMissingDays?: string[];
  coveredPeriod?: SeoPeriod | null;
};
export type SeoMatomo = {
  available: boolean;
  metrics: {
    organicVisitors: number | null;
    organicVisits?: number | null;
    pageViews: number | null;
    averageVisitDuration: number | null;
    bounceRate: number | null;
    conversions: number | null;
    sessions: number | null;
    organicConversionRate?: number | null;
  };
  groups: {
    siteId: number | null;
    report: string;
    timezone: string | null;
    days: number;
    complete: boolean;
  }[];
  landingPages: {
    page: string;
    sessions: number | null;
    organicVisits?: number | null;
  }[];
  dataThrough: string | null;
  lastSyncedAt: string | null;
  warnings: string[];
};
export type SeoInspection = {
  url: string;
  verdict: string | null;
  coverageState: string | null;
  robotsTxtState: string | null;
  indexingState: string | null;
  pageFetchState: string | null;
  lastCrawlTime: string | null;
  googleCanonical: string | null;
  userCanonical: string | null;
  crawledAs: string | null;
  sitemap: string[];
  referringUrls: string[];
};
export type SeoSitemap = {
  path: string;
  lastSubmitted: string | null;
  lastDownloaded: string | null;
  isPending: boolean | null;
  warnings: number | null;
  errors: number | null;
};
export type SeoRecommendation = {
  id: string;
  category: string;
  priority: string;
  status: string;
  url?: string | null;
  message?: string;
  startDate?: string;
  endDate?: string;
  rule?: string;
  ruleVersion?: string | number;
  source?: string;
  confidence?: string | number;
  evidence?: Record<string, unknown>;
  detectedAt?: string;
  lastDetectedAt?: string;
  taskId?: string | null;
  cmsEntryId?: string | null;
};
export type SeoFinding = {
  id?: string;
  code: string;
  severity: string;
  url?: string | null;
  message?: string;
  evidence?: Record<string, unknown>;
  source?: string;
};
export type SeoReport = {
  report: SeoReportKind;
  period: SeoPeriod;
  comparisonPeriod: SeoPeriod | null;
  dimension: Dimension | null;
  metrics: SeoMetrics | null;
  comparisonMetrics: SeoMetrics | null;
  rows: SeoRow[];
  pagination: { nextCursor: string | null; retrievedRows: number };
  freshness: SeoFreshness;
  completeness: SeoCompleteness;
  warnings: string[];
  error: { code: string; retryable: boolean } | null;
  data: {
    matomo?: SeoMatomo;
    matomoComparison?: SeoMatomo;
    inspection?: SeoInspection;
    sitemaps?: SeoSitemap[];
    records?: (SeoRecommendation | SeoFinding)[];
    lastAnalysisAt?: string | null;
  };
};

export const intelligencePath = (
  projectId: string,
  websiteId: string,
  suffix = "",
) => seoPath(projectId, `${websitePath(websiteId)}/intelligence${suffix}`);

export type SeoSettings = {
  analytics?: import("@/platform/analytics/website-analytics").AnalyticsBinding | null;
  retentionDays: number;
  keywordRetentionDays: number;
  dailySync: boolean;
  recommendationIntervalDays: number;
  weeklyReport: boolean;
  notifyRankingLoss?: boolean;
  notifyCriticalAudit?: boolean;
  monthlyReport: boolean;
  crawlEnabled: boolean;
  crawlMaxPages: number;
  crawlMaxDepth: number;
  thresholds?: Record<string, number>;
  matomo?: { connectionId: string; siteId: number } | null;
  cmsSiteId?: string | null;
};
export type SeoRun = {
  id: string;
  status: string;
  createdAt?: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  checkedUrls?: number;
  processedDays?: number;
  totalDays?: number;
  error?: string | null;
  errorCode?: string | null;
  progress?: {
    checkedUrls?: number;
    completedWindows?: number;
    totalWindows?: number;
    plannedDays?: number;
  };
};
export type SeoStatus = {
  settings: SeoSettings;
  binding: unknown;
  latestSync: SeoRun | null;
  latestAudit: SeoRun | null;
};
export type SeoAudit = SeoRun & {
  scope?: string;
  result?: {
    checkedUrls?: number;
    findings?: SeoFinding[];
    coverage?: string[];
  };
  findings?: SeoFinding[];
  coverage?: string[];
  nextOffset?: number | null;
};
export type SeoSavedReport = SeoRun & {
  options?: { cadence?: string };
  result?: Pick<
    SeoReport,
    | "period"
    | "comparisonPeriod"
    | "metrics"
    | "comparisonMetrics"
    | "freshness"
    | "completeness"
    | "warnings"
    | "error"
  > & {
    topPages?: SeoRow[];
    topKeywords?: SeoRow[];
    recommendations?: SeoRecommendation[];
    recentAudit?: {
      id: string;
      finishedAt: string | null;
      progress: SeoRun["progress"];
    } | null;
    inspectionCount?: number;
    matomo?: SeoMatomo;
  };
};
export type SeoContent = {
  entryId: string;
  title: string;
  url: string;
  revision: number;
  lastPublishedAt: string | null;
  previousPublishedAt?: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
};
export type SeoContentPerformance = {
  entry: SeoContent;
  performance: SeoReport;
  indexing: SeoReport;
  keywords: SeoReport | null;
  comparison:
    "publication_windows_observational" | "previous_period_observational";
  warnings: string[];
};
export type SeoList<T> = { items: T[]; nextCursor: string | null };
