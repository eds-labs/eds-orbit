import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  registeredAnalyticsSummary,
  registeredOrganicAnalytics,
} from "../modules/contributions.ts";

export type AnalyticsBinding = { connectionId: string; siteId: number };
export type AnalyticsPeriod = { startDate: string; endDate: string };
export type AnalyticsSummaryState =
  | "unconfigured"
  | "auth_error"
  | "permission_denied"
  | "not_imported"
  | "partial"
  | "no_traffic"
  | "stale"
  | "complete";
export type AnalyticsSummary = {
  source: "matomo";
  available: boolean;
  state?: AnalyticsSummaryState;
  coverage?: {
    expectedDays: number;
    importedDays: number;
    missingDays: string[];
  };
  searchEngines?: Array<{ name: string; sessions: number }>;
  metrics: {
    organicVisitors: number | null;
    sessions: number | null;
    pageViews: number | null;
    averageVisitDuration: number | null;
    bounceRate: number | null;
    conversions: number | null;
    organicVisits?: number | null;
    organicConversionRate?: number | null;
  };
  groups: Array<{
    siteId: number | null;
    report: string;
    timezone: string | null;
    sessions: number | null;
    pageViews: number | null;
    conversions: number | null;
    days: number;
    complete: boolean;
    lastSyncedAt: string | null;
  }>;
  landingPages: Array<{ page: string; sessions: number | null }>;
  dataThrough: string | null;
  lastSyncedAt: string | null;
  warnings: string[];
};
export type AnalyticsSummaryReader = (
  tx: DbTx,
  scope: Scope,
  period: AnalyticsPeriod,
  binding?: AnalyticsBinding,
) => Promise<AnalyticsSummary>;

export type AnalyticsSummaryContribution = {
  read: AnalyticsSummaryReader;
  canRead: (
    tx: DbTx,
    scope: Scope,
    binding?: AnalyticsBinding,
  ) => Promise<boolean>;
};

export async function canReadSeoMatomoSummary(
  tx: DbTx,
  scope: Scope,
  binding?: AnalyticsBinding,
): Promise<boolean> {
  const source = registeredAnalyticsSummary("matomo");
  return source ? source.canRead(tx, scope, binding) : false;
}

export function unavailableMatomoSummary(
  warning: string,
  state?: AnalyticsSummaryState,
): AnalyticsSummary {
  return {
    source: "matomo",
    available: false,
    ...(state ? { state } : {}),
    metrics: {
      organicVisitors: null,
      sessions: null,
      pageViews: null,
      averageVisitDuration: null,
      bounceRate: null,
      conversions: null,
    },
    groups: [],
    landingPages: [],
    dataThrough: null,
    lastSyncedAt: null,
    warnings: [warning],
  };
}

/** Optional provider contribution: never imports a module's implementation. */
export async function getSeoMatomoSummary(
  tx: DbTx,
  scope: Scope,
  period: AnalyticsPeriod,
  binding?: AnalyticsBinding,
): Promise<AnalyticsSummary> {
  const read = registeredAnalyticsSummary("matomo");
  return read
    ? read.read(tx, scope, period, binding)
    : unavailableMatomoSummary("MATOMO_UNAVAILABLE", "unconfigured");
}

export type OrganicAnalyticsBinding =
  | { provider?: "matomo"; connectionId: string; siteId: string }
  | {
      provider: "native";
      siteId: string;
      connectionId?: never;
      conversionDefinition?: "orbit-conversions-v2";
    };
export type OrganicAnalyticsCoverage = {
  expectedDays: number;
  importedDays: number;
  missingDays: string[];
};
export type OrganicAnalyticsCatalog = {
  state: AnalyticsSummaryState;
  timezone: string | null;
  attribution: string | null;
  /** Opaque configuration proof for rechecking a read or a pending approval. */
  version: string | null;
  /** Stable measurement identity, excluding unrelated changes to the goal catalog. */
  comparisonKey: string | null;
  goals: Array<{ externalGoalId: string; label: string }>;
  warnings: string[];
};
export type OrganicAnalyticsGoalFact = {
  externalGoalId: string;
  visits: number | null;
  convertedVisits: number | null;
  conversions: number | null;
  rate: number | null;
  coverage: OrganicAnalyticsCoverage;
};
export type OrganicAnalyticsFacts = {
  metricDefinition?: string;
  state: AnalyticsSummaryState;
  timezone: string | null;
  visits: number | null;
  pageViews: number | null;
  conversions: number | null;
  conversionRate: number | null;
  coverage: OrganicAnalyticsCoverage | null;
  pageCoverage: OrganicAnalyticsCoverage | null;
  dataThrough: string | null;
  landingPages: Array<{ url: string; visits: number | null }>;
  goals: OrganicAnalyticsGoalFact[];
  warnings: string[];
};

/** Providers must verify their own binding and caller access before releasing facts. */
export type OrganicAnalyticsContribution = {
  describe(
    tx: DbTx,
    scope: Scope,
    binding: OrganicAnalyticsBinding,
  ): Promise<OrganicAnalyticsCatalog>;
  read(
    tx: DbTx,
    scope: Scope,
    binding: OrganicAnalyticsBinding,
    request: {
      period: AnalyticsPeriod;
      page?: string;
      goalIds: string[];
      version: string;
    },
  ): Promise<OrganicAnalyticsFacts | null>;
};

export function organicAnalyticsSource(source: string) {
  return registeredOrganicAnalytics(source);
}
