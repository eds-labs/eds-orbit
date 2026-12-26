export type SavedMatomoDataset = {
  kind: "transfer" | "marketing";
  id: string;
  label: string;
  timezone: string;
  externalSiteId: string;
  connectionId?: string;
  startDate?: string;
  endDate?: string;
  metricDefinition: string;
};

export type MatomoSegment = "all" | "organic_search";

export type SavedMatomoMetric =
  | "pageviews"
  | "sessions"
  | "visitors"
  | "events"
  | "conversions"
  | "convertedSessions"
  | "revenueMicros"
  | "bounceCount"
  | "visitDurationSeconds"
  | "entryVisits"
  | "impressions"
  | "clicks"
  | "outlinkClicks";

export type SavedMatomoRow = {
  id: string;
  date: string;
  reportMethod: string;
  label: string;
  metrics: Partial<Record<SavedMatomoMetric, number | null>>;
  complete: boolean;
  limitations: string[];
  sourceUpdatedAt: string | null;
  sourceReceivedAt: string;
  correctionVersion: number;
  deleted: boolean;
  externalGoalId?: string;
  currency?: string;
  nativeGoal?: { id: string; revision: number };
};

export type AnalyticsEvidenceQuality = {
  status: "empty" | "partial" | "observed";
  reasons: string[];
  missingDays: string[];
};

export type SavedMatomoReports = {
  dataset: SavedMatomoDataset;
  source: "matomo-import" | "matomo-marketing";
  metricDefinition: string;
  period: { startDate: string; endDate: string; timezone: string };
  segment: MatomoSegment;
  rows: SavedMatomoRow[];
  totalRows: number;
  limit: number;
  offset: number;
  dataThrough: string | null;
  lastCheckedAt: string | null;
  quality: AnalyticsEvidenceQuality;
};

export type ProviderComparisonRow = {
  key: string;
  label: string;
  dimension: "metric" | "source" | "landing" | "goal";
  native: number | null;
  matomo: number | null;
  status: "comparable" | "limited" | "non_comparable" | "missing";
  reasons: string[];
  delta: {
    absolute: number;
    relative: number | null;
    percentagePoints?: number;
  } | null;
  unit?: "count" | "seconds" | "ratio";
};

export type ProviderComparisonV2 = {
  site: { id: string; name: string; timezone: string };
  source: "orbit-native-vs-matomo";
  metricDefinition: "orbit-provider-comparison-v2";
  segment: MatomoSegment;
  period: {
    startDate: string;
    endDate: string;
    nativeTimezone: string;
    matomoTimezone: string;
    nativeStart: string;
    nativeEnd: string;
    matomoStart?: string;
    matomoEnd?: string;
  };
  native: {
    metricDefinition: string;
    dataThrough: string | null;
    quality: AnalyticsEvidenceQuality;
  };
  matomo: Pick<
    SavedMatomoReports,
    "dataset" | "dataThrough" | "lastCheckedAt" | "quality"
  >;
  rows: ProviderComparisonRow[];
  timeSeries: {
    date: string;
    pageviews: ProviderComparisonRow;
    sessions: ProviderComparisonRow;
  }[];
};
