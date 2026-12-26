import type { AnalyticsSite } from "./api";
export type ImportRequest = {
  connectionId: string;
  matomoSiteId: string;
  timezone: string;
  reports?: string[];
  startDate: string;
  endDate: string;
  goalMappings: {
    externalGoalId: string;
    nativeGoalId: string;
    nativeGoalRevision: number;
  }[];
};
export type ComparisonMetric = {
  absolute: number;
  relative: number | null;
} | null;
export type ComparisonDay = {
  date: string;
  closed: boolean;
  comparable: boolean;
  reasons: string[];
  native: {
    pageviews: number | null;
    sessions: number | null;
    visitors: number | null;
    conversions: number | null;
    dataThrough: string | null;
    quality: { status: string; reasons: string[] };
  };
  matomo: {
    pageviews: number | null;
    sessions: number | null;
    visitors: number | null;
    conversions: number | null;
    dataThrough: string | null;
    metricDefinition: string;
  };
  goalComparisons?: {
    externalGoalId: string;
    nativeGoalId: string;
    nativeGoalRevision: number;
    nativeGoalName: string | null;
    definition: "mapped-browser-goal-observations-v1";
    native: number | null;
    matomo: number | null;
    delta: ComparisonMetric;
  }[];
  delta: { pageviews: ComparisonMetric; sessions: ComparisonMetric };
};
export type ProviderComparison = {
  site: AnalyticsSite;
  importId: string;
  period: { startDate: string; endDate: string; timezone: string };
  source: "orbit-native-vs-matomo";
  fingerprint: string;
  metricDefinition: "orbit-provider-comparison-v1";
  days: ComparisonDay[];
  gate: {
    requiredDays: 7;
    observedComparableDays: number;
    consecutiveDays: number;
    minimumWindowMet: boolean;
    providerSwitchApproved: false;
  };
  reasons: string[];
};
export function validComparisonRange(start: string, end: string) {
  const valid = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
  return (
    valid(start) &&
    valid(end) &&
    end >= start &&
    Date.parse(end) - Date.parse(start) < 31 * 86400000
  );
}
export function validGoalMappings(mappings: ImportRequest["goalMappings"]) {
  return (
    mappings.length <= 50 &&
    new Set(mappings.map((mapping) => mapping.externalGoalId)).size ===
      mappings.length &&
    mappings.every(
      (mapping) =>
        /^[1-9]\d{0,9}$/.test(mapping.externalGoalId) &&
        Boolean(mapping.nativeGoalId) &&
        Number.isSafeInteger(mapping.nativeGoalRevision) &&
        mapping.nativeGoalRevision > 0,
    )
  );
}
export type ImportSource = {
  binding: { connectionId: string; siteId: string };
  label: string;
  version: number;
  timezones: string[];
  goals: { externalGoalId: string; label: string }[];
  warnings: string[];
};
export type ImportPreview = {
  fingerprint: string;
  input: ImportRequest;
  source: ImportSource;
  target: { id: string; name: string; configVersion: number };
  coverage: { totalRows: number; previewRows: number; missingDays: string[] };
  warnings: string[];
};
export type ImportRun = {
  id: string;
  version: number;
  siteId: string;
  status:
    | "queued"
    | "running"
    | "retry_scheduled"
    | "completed"
    | "partial"
    | "failed";
  spec: {
    id: string;
    connectionId: string;
    externalSiteId: string;
    metricDefinition: string;
    timezone: string;
    startDate: string;
    endDate: string;
    targetConfigVersion: number;
    reports: string[];
    goalMappings: ImportRequest["goalMappings"];
  };
  progress: {
    checkpoint: number;
    processedRows: number;
    appliedRows: number;
    unchangedRows: number;
    staleRows: number;
    totalRows: number;
  };
  error: string | null;
  createdAt: string;
  updatedAt: string;
  canRetry: boolean;
};
export type ImportedHistoryRow = {
  report: string;
  reportMethod: string;
  date: string;
  rowKey: string;
  label: string;
  segment: string;
  externalGoalId?: string;
  currency?: string;
  metrics: Partial<
    Record<
      | "pageviews"
      | "sessions"
      | "visitors"
      | "events"
      | "conversions"
      | "convertedSessions"
      | "revenueMicros",
      number | null
    >
  >;
  sourceUpdatedAt?: string;
  sourceReceivedAt: string;
  complete: boolean;
  limitations: string[];
  source: "matomo-import";
  connectionId: string;
  externalSiteId: string;
  metricDefinition: string;
  timezone: string;
  goalMapping: {
    externalGoalId: string;
    nativeGoalId: string;
    nativeGoalRevision: number;
  } | null;
  correctionVersion: number;
  importId: string;
  importedAt: string;
};
export type ImportedHistory = {
  source: "matomo-import";
  metricDefinition: "matomo-import-history-v1";
  rows: ImportedHistoryRow[];
  totalRows: number;
  dataThrough: string | null;
  quality: {
    status: "empty" | "partial" | "observed";
    reasons: string[];
    missingDays: string[];
  };
  period: { startDate: string; endDate: string };
};
export const importReports = [
  "daily",
  "page",
  "source",
  "campaign",
  "conversion",
] as const;
