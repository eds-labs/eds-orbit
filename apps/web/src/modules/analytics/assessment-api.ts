import type { SavedMatomoDataset, MatomoSegment } from "../../../../../packages/module-contracts/src/analytics-provider-comparison";
import { sitePath } from "./api";
import type { MetricDefinition } from "./report-api";

export type AssessmentPeriod = { startDate: string; endDate: string };
export type TrafficSegment = MatomoSegment;
export type { ProviderComparisonRow, ProviderComparisonV2, SavedMatomoReports } from "../../../../../packages/module-contracts/src/analytics-provider-comparison";

type QualityState = { status: string; reasons: string[]; missingDays?: string[] };
export type QualityDay = {
  date: string;
  status: string;
  reasons: string[];
  acceptedEvents: number | null;
  rejectedRequests: number | null;
  duplicateEvents: number | null;
  processedEvents: number | null;
  quarantinedEvents: number | null;
  retryAttempts: number | null;
  unmappedBusinessConversions: number | null;
  pendingEvents?: number;
  periodQuarantinedEvents?: number;
  derivedPending?: number;
  collectorMinutesChecked?: number;
  workerMinutesChecked?: number;
  expectedMinutes?: number;
};
export type DataQualityReport = {
  site: { id: string; name: string; timezone: string };
  source: string;
  metricDefinition: MetricDefinition;
  qualityDefinition: string;
  period: AssessmentPeriod & { start: string; end: string; timezone: string };
  dataThrough: string | null;
  quality: QualityState;
  days: QualityDay[];
  queue: {
    pending: number;
    quarantined: number;
    derivedPending: number;
    oldestPendingAgeSeconds: number | null;
    derivedOldestAgeSeconds: number | null;
  };
  collector: { state: string; checkedAt: string | null };
  worker: { state: string; checkedAt: string | null };
  watermarks: { occurredAt: string | null; receivedAt: string | null; processedAt: string | null };
  diagnostics: {
    missingSessionIdentity: number | null;
    missingVisitorIdentity: number | null;
    unattributedBusinessConversions: number | null;
  };
};

export type MatomoDataset = SavedMatomoDataset;
export type MatomoDatasets = { datasets: MatomoDataset[] };

export function matomoDatasetKey(dataset: MatomoDataset) {
  return JSON.stringify([dataset.kind, dataset.id, dataset.externalSiteId, dataset.timezone]);
}

export function assessmentPath(
  projectId: string,
  siteId: string,
  suffix: string,
  period: AssessmentPeriod,
  filters: Record<string, string> = {},
) {
  const params = new URLSearchParams({ ...period, ...filters });
  return sitePath(projectId, siteId, `${suffix}?${params}`);
}

export function datasetFilters(dataset: MatomoDataset, segment: TrafficSegment) {
  const filters: Record<string, string> = { datasetKind: dataset.kind, segment };
  if (dataset.kind === "transfer") filters.importId = dataset.id;
  else {
    filters.connectionId = dataset.connectionId ?? dataset.id;
    filters.externalSiteId = dataset.externalSiteId;
    filters.timezone = dataset.timezone;
  }
  return filters;
}
