import type { AnalyticsReportResult } from "../../../../../packages/analytics-store/src/reporting.ts";
import type {
  ImportedHistoryRow,
  ImportSpec,
} from "../../../../../packages/analytics-store/src/import-contract.ts";
import type { ConversionGoalReportRow } from "../../../../../packages/analytics-store/src/conversion-report.ts";
import {
  comparisonMetrics,
  type ComparisonDay,
  type ComparisonValues,
} from "./comparison-contract.ts";
const empty = (): ComparisonValues => ({
  pageviews: null,
  sessions: null,
  visitors: null,
  conversions: null,
});
const gaps = new Set([
  "PENDING_EVENTS",
  "QUARANTINED_EVENTS",
  "RETENTION_LIMIT",
  "RETENTION_LIMITED",
  "CONFIGURATION_STALE",
  "TRACKING_DISABLED",
  "AGGREGATES_PENDING",
  "CONVERSIONS_PENDING",
]);
const safe = (v: unknown): number | null =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
function sum(values: (number | null | undefined)[]): number | null {
  if (!values.length || values.some((v) => safe(v) === null)) return null;
  return safe(values.reduce<number>((total, v) => total + v!, 0));
}
export function calculateComparisonDay(
  date: string,
  native: AnalyticsReportResult & { goals?: ConversionGoalReportRow[] },
  history: ImportedHistoryRow[],
  spec: ImportSpec,
  now = new Date(),
): ComparisonDay {
  const reasons: string[] = [];
  const closed = Date.parse(native.period.end) <= now.getTime();
  if (!closed) reasons.push("OPEN_CALENDAR_DAY");
  const rows = history.filter(
    (r) =>
      !r.deleted &&
      r.date === date &&
      r.report === "daily" &&
      r.reportMethod === "VisitsSummary.get" &&
      r.segment === "all" &&
      r.timezone === spec.timezone &&
      r.metricDefinition === spec.metricDefinition,
  );
  const source = rows.length === 1 ? rows[0] : null;
  if (!source)
    reasons.push(
      rows.length
        ? "MATOMO_DAILY_SUMMARY_AMBIGUOUS"
        : "MATOMO_DAILY_SUMMARY_MISSING",
    );
  if (source?.limitations.length)
    reasons.push(...source.limitations.map((v) => "MATOMO_" + v));
  const n: ComparisonValues = {
    pageviews: safe(native.metrics.pageviews),
    sessions: safe(native.metrics.sessions),
    visitors: safe(native.metrics.visitors),
    conversions: null,
  };
  const m = empty();
  if (source) {
    m.pageviews = safe(source.metrics.pageviews);
    m.sessions = safe(source.metrics.sessions);
    m.visitors = safe(source.metrics.visitors);
  }
  const goalComparisons: NonNullable<ComparisonDay["goalComparisons"]> = [];
  if (spec.goalMappings.length) {
    const nativeValues: (number | null | undefined)[] = [],
      matomoValues: (number | null | undefined)[] = [];
    const mapped = new Set<string>();
    for (const mapping of spec.goalMappings) {
      const identity = mapping.nativeGoalId + ":" + mapping.nativeGoalRevision;
      if (mapped.has(identity)) {
        reasons.push("GOAL_MAPPING_NOT_ONE_TO_ONE");
        nativeValues.push(null);
        break;
      }
      mapped.add(identity);
      const nativeGoal = native.goals?.find(
        (g) =>
          g.goalId === mapping.nativeGoalId &&
          g.goalRevision === mapping.nativeGoalRevision,
      );
      const matches = history.filter(
        (r) =>
          !r.deleted &&
          r.date === date &&
          r.report === "conversion" &&
          r.reportMethod === "Goals.get" &&
          r.segment === "all" &&
          r.externalGoalId === mapping.externalGoalId &&
          r.timezone === spec.timezone &&
          r.metricDefinition === spec.metricDefinition &&
          r.goalMapping?.nativeGoalId === mapping.nativeGoalId &&
          r.goalMapping.nativeGoalRevision === mapping.nativeGoalRevision,
      );
      nativeValues.push(nativeGoal?.conversions);
      const goal = matches.length === 1 ? matches[0] : null;
      const goalFetched = goal?.sourceUpdatedAt
        ? Date.parse(goal.sourceUpdatedAt)
        : NaN;
      const goalComplete =
        goal?.complete &&
        !goal.limitations.some((r) =>
          /TRUNCAT|FAIL|PENDING|MISSING|RETENTION/i.test(r),
        ) &&
        Number.isFinite(goalFetched) &&
        goalFetched >= Date.parse(native.period.end) &&
        goalFetched <= now.getTime() + 300000;
      matomoValues.push(goalComplete ? goal!.metrics.conversions : null);
      if (nativeGoal?.serverRequired || nativeGoal?.classification === "macro")
        continue;
      const comparableScope =
        closed &&
        native.period.timezone === spec.timezone &&
        !!native.dataThrough &&
        !native.quality.reasons.some((reason) => gaps.has(reason));
      const nativeObserved = comparableScope
        ? safe(nativeGoal?.browserObservedConversions)
        : null;
      const matomoObserved =
        comparableScope && goalComplete
          ? safe(goal?.metrics.conversions)
          : null;
      goalComparisons.push({
        ...mapping,
        nativeGoalName: nativeGoal?.name ?? null,
        definition: "mapped-browser-goal-observations-v1",
        native: nativeObserved,
        matomo: matomoObserved,
        delta:
          nativeObserved !== null && matomoObserved !== null
            ? {
                absolute: nativeObserved - matomoObserved,
                relative:
                  matomoObserved === 0
                    ? null
                    : (nativeObserved - matomoObserved) / matomoObserved,
              }
            : null,
      });
    }
    n.conversions = sum(nativeValues);
    m.conversions = sum(matomoValues);
    if (n.conversions === null || m.conversions === null)
      reasons.push("MAPPED_GOAL_OBSERVATIONS_INCOMPLETE");
  } else reasons.push("GOAL_MAPPING_REQUIRED_FOR_CONVERSION_COMPARISON");
  const delta = Object.fromEntries(
    comparisonMetrics.map((key) => [
      key,
      n[key] === null || m[key] === null
        ? null
        : {
            absolute: n[key]! - m[key]!,
            relative: m[key] === 0 ? null : (n[key]! - m[key]!) / m[key]!,
          },
    ]),
  ) as ComparisonDay["delta"];
  const nativeReasons = native.quality.reasons.filter((r) => gaps.has(r));
  if (nativeReasons.length)
    reasons.push(...nativeReasons.map((v) => "NATIVE_" + v));
  if (!native.dataThrough || native.quality.coverage.totalEvents === 0)
    reasons.push("NATIVE_OBSERVATIONS_MISSING");
  if (native.period.timezone !== spec.timezone)
    reasons.push("TIMEZONE_MISMATCH");
  if (!source?.complete) reasons.push("MATOMO_COVERAGE_NOT_CONFIRMED");
  // Paired closed observations support review; neither provider proves a complete census.
  const fetched = source?.sourceUpdatedAt
    ? Date.parse(source.sourceUpdatedAt)
    : NaN;
  const fetchedAfterClose =
    Number.isFinite(fetched) &&
    fetched >= Date.parse(native.period.end) &&
    fetched <= now.getTime() + 300000;
  if (!fetchedAfterClose) reasons.push("MATOMO_CLOSED_DAY_FETCH_UNCONFIRMED");
  const comparable =
    closed &&
    !!source &&
    source.complete &&
    fetchedAfterClose &&
    n.pageviews !== null &&
    m.pageviews !== null &&
    !!native.dataThrough &&
    native.quality.coverage.totalEvents > 0 &&
    !nativeReasons.length &&
    native.period.timezone === spec.timezone &&
    !source.limitations.some((r) =>
      /TRUNCAT|FAIL|PENDING|MISSING|RETENTION/i.test(r),
    );
  return {
    date,
    closed,
    comparable,
    reasons: [...new Set(reasons)],
    native: { ...n, dataThrough: native.dataThrough, quality: native.quality },
    matomo: {
      ...m,
      dataThrough: source?.sourceUpdatedAt ?? source?.sourceReceivedAt ?? null,
      metricDefinition: spec.metricDefinition,
    },
    delta,
    ...(goalComparisons.length && { goalComparisons }),
  };
}
export function comparisonGate(days: ComparisonDay[]) {
  let consecutive = 0,
    longest = 0,
    previous = "";
  for (const day of [...days].sort((a, b) => a.date.localeCompare(b.date))) {
    consecutive = day.comparable
      ? previous && Date.parse(day.date) - Date.parse(previous) !== 86400000
        ? 1
        : consecutive + 1
      : 0;
    longest = Math.max(longest, consecutive);
    previous = day.date;
  }
  return {
    requiredDays: 7,
    observedComparableDays: days.filter((d) => d.comparable).length,
    consecutiveDays: longest,
    minimumWindowMet: longest >= 7,
    providerSwitchApproved: false as const,
  };
}
