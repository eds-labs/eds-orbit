import type { AnalyticsDataQuality } from "../../../../../packages/analytics-store/src/data-quality.ts";
import type {
  ProviderComparisonRow,
  ProviderComparisonV2,
} from "../../../../../packages/module-contracts/src/analytics-provider-comparison.ts";
import { resolveLocalTime } from "../../platform/time/zoned-time.ts";

const timezone = "Europe/Berlin";
const segments = ["all", "organic_search"] as const;
const keys = ["sessions", "pageviews"] as const;
const minimumDays = 14;
const minimumMatomoCount = 100;
const dayMs = 86_400_000;
type MetricKey = (typeof keys)[number];
type AcceptanceInput = {
  comparisons: readonly ProviderComparisonV2[];
  quality: AnalyticsDataQuality;
  sessionScopeVerified: boolean;
  siteLinkVerified?: boolean;
  replayWindowClosed: boolean;
  confirmedOutcomesVerified: boolean;
};

function calendarWindow(period: AnalyticsDataQuality["period"]) {
  const first = Date.parse(`${period.startDate}T00:00:00Z`);
  const last = Date.parse(`${period.endDate}T00:00:00Z`);
  if (
    period.timezone !== timezone ||
    !Number.isFinite(first) ||
    !Number.isFinite(last) ||
    first < Date.UTC(100, 0, 1) ||
    last >= Date.UTC(9999, 11, 31) ||
    new Date(first).toISOString().slice(0, 10) !== period.startDate ||
    new Date(last).toISOString().slice(0, 10) !== period.endDate ||
    last < first ||
    last - first >= 366 * dayMs
  )
    return null;

  const boundaries: { date: string; at: number }[] = [];
  for (let at = first; at <= last + dayMs; at += dayMs) {
    const date = new Date(at).toISOString().slice(0, 10);
    const localMidnight = resolveLocalTime(`${date}T00:00`, timezone);
    if (localMidnight.kind !== "exact") return null;
    boundaries.push({ date, at: +localMidnight.at });
  }
  const start = boundaries[0]!.at;
  const end = boundaries.at(-1)!.at;
  if (Date.parse(period.start) !== start || Date.parse(period.end) !== end)
    return null;
  const days = boundaries.slice(0, -1).map(({ date, at }, index) => ({
    date,
    expectedMinutes: (boundaries[index + 1]!.at - at) / 60_000,
  }));
  return { start, end, days };
}

function measure(value: number | null | undefined) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function hasDayCoverage(
  day: AnalyticsDataQuality["days"][number] | undefined,
  expected: { date: string; expectedMinutes: number },
) {
  return (
    day?.date === expected.date &&
    day.expectedMinutes === expected.expectedMinutes &&
    day.collectorMinutesChecked === expected.expectedMinutes &&
    day.workerMinutesChecked === expected.expectedMinutes &&
    day.pendingEvents === 0 &&
    day.periodQuarantinedEvents === 0 &&
    day.quarantinedEvents === 0 &&
    day.derivedPending === 0 &&
    day.unmappedBusinessConversions === 0 &&
    day.missingSessionIdentity === 0 &&
    day.missingVisitorIdentity === 0 &&
    ((day.status === "observed" &&
      !day.reasons.length &&
      (measure(day.observedEvents) ?? 0) > 0) ||
      (day.status === "observed_zero" &&
        day.observedEvents === 0 &&
        day.acceptedEvents === 0 &&
        day.duplicateEvents === 0 &&
        day.reasons.every(
          (reason) => reason === "ZERO_ACCEPTED_EVENTS_DURING_MONITORED_WINDOW",
        )))
  );
}

function datasetBinding(comparison: ProviderComparisonV2) {
  const dataset = comparison.matomo.dataset;
  return JSON.stringify([
    dataset.kind,
    dataset.id,
    dataset.externalSiteId,
    dataset.connectionId,
    dataset.timezone,
    dataset.metricDefinition,
    dataset.startDate,
    dataset.endDate,
  ]);
}

function matchesWindow(
  comparison: ProviderComparisonV2,
  period: AnalyticsDataQuality["period"],
  window: NonNullable<ReturnType<typeof calendarWindow>>,
) {
  const selected = comparison.period;
  return (
    comparison.source === "orbit-native-vs-matomo" &&
    comparison.metricDefinition === "orbit-provider-comparison-v2" &&
    comparison.native.metricDefinition === "orbit-native-v2" &&
    comparison.site.timezone === timezone &&
    comparison.matomo.dataset.timezone === timezone &&
    selected.startDate === period.startDate &&
    selected.endDate === period.endDate &&
    selected.nativeTimezone === timezone &&
    selected.matomoTimezone === timezone &&
    Date.parse(selected.nativeStart) === window.start &&
    Date.parse(selected.nativeEnd) === window.end &&
    Date.parse(selected.matomoStart ?? "") === window.start &&
    Date.parse(selected.matomoEnd ?? "") === window.end &&
    comparison.timeSeries.length === window.days.length &&
    window.days.every(
      ({ date }, index) => comparison.timeSeries[index]?.date === date,
    )
  );
}

function matchesStoredEvidence(
  comparison: ProviderComparisonV2,
  quality: AnalyticsDataQuality,
  end: number,
  scopeVerified: boolean,
) {
  const native = comparison.native.quality;
  const matomo = comparison.matomo.quality;
  const zeroDates = new Set(
    quality.days
      .filter(({ status }) => status === "observed_zero")
      .map(({ date }) => date),
  );
  const allZero = zeroDates.size === quality.days.length;
  const matomoCheckedAt =
    comparison.matomo.dataset.kind === "transfer"
      ? comparison.matomo.dataThrough
      : comparison.matomo.lastCheckedAt;
  return (
    (native.status === "observed" || (native.status === "empty" && allZero)) &&
    native.missingDays.every((date) => zeroDates.has(date)) &&
    native.reasons.every(
      (reason) =>
        reason === "OBSERVATION_COVERAGE_UNKNOWN" ||
        (allZero && reason === "NO_OBSERVATIONS"),
    ) &&
    matomo.status === "observed" &&
    !matomo.missingDays.length &&
    Date.parse(matomoCheckedAt ?? "") >= end &&
    matomo.reasons.every(
      (reason) =>
        reason === "STORED_MATOMO_FACTS_ONLY" ||
        (scopeVerified && reason === "CONSENT_RULES_NOT_VERIFIED"),
    )
  );
}

function compareRow(
  row: ProviderComparisonRow | undefined,
  key: MetricKey,
  sessionScopeVerified: boolean,
  siteLinkVerified: boolean,
) {
  if (
    !row ||
    row.key !== key ||
    row.dimension !== "metric" ||
    row.unit !== "count" ||
    measure(row.native) === null ||
    measure(row.matomo) === null
  )
    return false;
  const reasons = row.reasons.filter(
    (reason) => reason !== "LARGE_OBSERVED_DIFFERENCE",
  );
  if (row.status === "comparable") return !reasons.length;
  return (
    row.status === "non_comparable" &&
    reasons.length > 0 &&
    reasons.every(
      (reason) =>
        (reason === "SESSION_DEFINITIONS_UNVERIFIED" &&
          key === "sessions" &&
          sessionScopeVerified) ||
        (reason === "MATOMO_SITE_LINK_UNVERIFIED" && siteLinkVerified),
    )
  );
}

/** Evaluate current, scoped observations. Operator attestations are verified by the caller. */
export function evaluateProductionAcceptance({
  comparisons,
  quality,
  sessionScopeVerified,
  siteLinkVerified = false,
  replayWindowClosed,
  confirmedOutcomesVerified,
}: AcceptanceInput) {
  const blockers: string[] = [];
  const window = calendarWindow(quality.period);
  if (!window || window.days.length < minimumDays)
    blockers.push("AP05_MINIMUM_WINDOW_NOT_MET");
  if (!replayWindowClosed) blockers.push("AP05_REPLAY_WINDOW_OPEN");
  if (!confirmedOutcomesVerified)
    blockers.push("AP05_CONFIRMED_OUTCOMES_UNVERIFIED");
  if (!sessionScopeVerified) blockers.push("AP05_SESSION_SCOPE_UNVERIFIED");

  const covered =
    !!window &&
    quality.source === "orbit-native" &&
    quality.metricDefinition === "orbit-native-v2" &&
    quality.qualityDefinition === "orbit-data-quality-v1" &&
    quality.collector.state === "healthy" &&
    quality.worker.state === "healthy" &&
    quality.quality.status === "observed" &&
    !quality.quality.missingDays.length &&
    quality.quality.reasons.every((reason) =>
      [
        "OBSERVATION_COVERAGE_UNKNOWN",
        "ZERO_ACCEPTED_EVENTS_DURING_MONITORED_WINDOW",
      ].includes(reason),
    ) &&
    quality.queue.pending === 0 &&
    quality.queue.quarantined === 0 &&
    quality.queue.derivedPending === 0 &&
    quality.days.length === window.days.length &&
    window.days.every((day, index) => hasDayCoverage(quality.days[index], day));
  if (!covered) blockers.push("AP05_NATIVE_COVERAGE_UNVERIFIED");

  const [first, second] = comparisons;
  const paired =
    !!window &&
    comparisons.length === segments.length &&
    first !== undefined &&
    second !== undefined &&
    segments.every((segment) =>
      comparisons.some((report) => report.segment === segment),
    ) &&
    first.site.id === second.site.id &&
    datasetBinding(first) === datasetBinding(second) &&
    comparisons.every((report) =>
      matchesWindow(report, quality.period, window),
    );
  if (!paired) blockers.push("AP05_COMPARISON_SCOPE_MISMATCH");

  const metrics = segments.flatMap((segment) => {
    const report = comparisons.find(
      (comparison) => comparison.segment === segment,
    );
    const stored =
      !!report &&
      !!window &&
      matchesStoredEvidence(report, quality, window.end, sessionScopeVerified);
    return keys.map((key) => {
      const rows = report?.rows.filter(
        (row) => row.key === key && row.dimension === "metric",
      );
      const row = rows?.length === 1 ? rows[0] : undefined;
      const native = measure(row?.native);
      const matomo = measure(row?.matomo);
      const reasons = new Set(row?.reasons ?? []);
      const comparable =
        covered &&
        paired &&
        stored &&
        compareRow(row, key, sessionScopeVerified, siteLinkVerified) &&
        report?.timeSeries.every((day) =>
          compareRow(day[key], key, sessionScopeVerified, siteLinkVerified),
        );
      let delta: { absolute: number; relative: number } | null = null;
      if (!comparable || native === null || matomo === null) {
        reasons.add("AP05_METRIC_EVIDENCE_INCOMPLETE");
        blockers.push(`${segment}:${key}:AP05_METRIC_EVIDENCE_INCOMPLETE`);
      } else {
        if (key === "sessions")
          reasons.delete("SESSION_DEFINITIONS_UNVERIFIED");
        reasons.delete("MATOMO_SITE_LINK_UNVERIFIED");
        if (matomo < minimumMatomoCount) {
          reasons.add("AP05_MATOMO_SAMPLE_TOO_SMALL");
          blockers.push(`${segment}:${key}:AP05_MATOMO_SAMPLE_TOO_SMALL`);
        }
        if (matomo > 0) {
          const absolute = native - matomo;
          delta = { absolute, relative: absolute / matomo };
          if (BigInt(Math.abs(absolute)) * 20n > BigInt(matomo)) {
            reasons.add("AP05_DIFFERENCE_OVER_FIVE_PERCENT");
            blockers.push(
              `${segment}:${key}:AP05_DIFFERENCE_OVER_FIVE_PERCENT`,
            );
          }
        }
      }
      return { segment, key, native, matomo, delta, reasons: [...reasons] };
    });
  });

  return { ready: !blockers.length, blockers, metrics };
}
