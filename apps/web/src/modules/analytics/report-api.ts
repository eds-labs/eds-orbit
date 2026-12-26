import { sitePath } from "./api";
export const dimensions = [
  "date",
  "page",
  "entry",
  "exit",
  "source",
  "searchEngine",
  "referrer",
  "social",
  "campaign",
  "device",
  "browser",
  "os",
  "event",
  "country",
  "region",
] as const;
export type Dimension = (typeof dimensions)[number];
export type Comparison = "none" | "previous" | "year";
export type MetricDefinition = "orbit-native-v1" | "orbit-native-v2";
export const sessionQualityMetrics = [
  "pageviewsPerSession",
  "sessionsWithPageviews",
  "eventOnlySessions",
  "averageLastPageDwellSeconds",
] as const;
type SessionQualityMetric = (typeof sessionQualityMetrics)[number];
type BaseReportMetric =
  | "pageviews"
  | "events"
  | "sessions"
  | "visitors"
  | "identifiedSessions"
  | "identifiedVisitors"
  | "averageDurationSeconds"
  | "bounceRate"
  | "conversions";
export type ReportMetric = BaseReportMetric | SessionQualityMetric;
export type ReportMetrics = Record<BaseReportMetric, number | null> &
  Partial<Record<SessionQualityMetric, number | null>>;
export type ReportRow = {
  key: string;
  label: string;
  pageviews: number;
  events: number;
  sessions: number | null;
  visitors: number | null;
  conversions?: number | null;
};
export type AnalyticsReport = {
  site: { id: string; name: string; timezone: string };
  period: {
    startDate?: string;
    endDate?: string;
    start?: string;
    end?: string;
    timezone?: string;
  };
  metrics: ReportMetrics;
  rows: ReportRow[];
  totalRows: number;
  source: "orbit-native";
  metricDefinition: string;
  dataThrough: string | null;
  quality: {
    status: "empty" | "partial" | "observed";
    reasons: string[];
    missingDays: string[];
    coverage: {
      sessionIdentifiedEvents: number;
      visitorIdentifiedEvents: number;
      totalEvents: number;
      countryIdentifiedEvents?: number;
      regionIdentifiedEvents?: number;
    };
  };
  comparison?: {
    startDate: string;
    endDate: string;
    metrics: ReportMetrics;
    quality?: AnalyticsReport["quality"];
    dataThrough?: string | null;
  } | null;
};
export type ReportSelection = {
  siteId: string;
  startDate: string;
  endDate: string;
  compare: Comparison;
  filter: string;
  metricDefinition?: MetricDefinition;
};
export function defaultPeriod(timezone: string, days = 28, now = new Date()) {
  let date: string;
  try {
    date = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    date = now.toISOString().slice(0, 10);
  }
  const end = Date.parse(date) - 86400000;
  return {
    startDate: new Date(end - (days - 1) * 86400000).toISOString().slice(0, 10),
    endDate: new Date(end).toISOString().slice(0, 10),
  };
}
export function validReportRange(start: string, end: string) {
  const valid = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
  return (
    valid(start) &&
    valid(end) &&
    end >= start &&
    Date.parse(end) - Date.parse(start) < 366 * 86400000
  );
}
export const filterNames: Partial<Record<Dimension, string>> = {
  page: "filterPage",
  entry: "filterPage",
  exit: "filterPage",
  source: "filterSource",
  country: "filterCountry",
  region: "filterRegion",
  searchEngine: "filterSearchEngine",
  social: "filterSocial",
  referrer: "filterReferrer",
  campaign: "filterCampaign",
  device: "filterDevice",
  browser: "filterBrowser",
  os: "filterOs",
  event: "filterEvent",
};
export function realtimePath(projectId: string, selection: ReportSelection) {
  const suffix = selection.metricDefinition
    ? `/realtime?${new URLSearchParams({ metricDefinition: selection.metricDefinition })}`
    : "/realtime";
  return sitePath(projectId, selection.siteId, suffix);
}
export function reportPath(
  projectId: string,
  selection: ReportSelection,
  dimension: Dimension,
  offset = 0,
  limit = 50,
) {
  const query = new URLSearchParams({
    startDate: selection.startDate,
    endDate: selection.endDate,
    compare: selection.compare,
    dimension,
    limit: String(limit),
    offset: String(offset),
  });
  if (selection.metricDefinition)
    query.set("metricDefinition", selection.metricDefinition);
  const filter = filterNames[dimension];
  if (filter && selection.filter) query.set(filter, selection.filter);
  return sitePath(projectId, selection.siteId, `/report?${query}`);
}
export function metricNumber(
  value: number | null | undefined,
  metric: ReportMetric,
  locale: string,
) {
  if (value == null || !Number.isFinite(value)) return "—";
  if (metric === "bounceRate")
    return new Intl.NumberFormat(locale, {
      style: "percent",
      maximumFractionDigits: 1,
    }).format(value);
  if (
    metric === "averageDurationSeconds" ||
    metric === "averageLastPageDwellSeconds"
  )
    return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)} s`;
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(
    value,
  );
}
