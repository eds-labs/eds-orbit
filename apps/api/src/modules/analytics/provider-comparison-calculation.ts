import type {
  ProviderComparisonRow,
  SavedMatomoDataset,
  SavedMatomoMetric,
  SavedMatomoRow,
} from "../../../../../packages/module-contracts/src/analytics-provider-comparison.ts";
import type { SavedHistorySourcePage } from "../../platform/analytics/history-source.ts";
import { siteToday } from "./report-contract.ts";

export function groupEvidenceBy<T, K>(
  rows: readonly T[],
  keyOf: (row: T) => K,
) {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

export function sumMeasured(values: readonly (number | null | undefined)[]) {
  let total = 0;
  if (!values.length) return null;
  for (const value of values) {
    if (value == null || !Number.isSafeInteger(value) || value < 0) return null;
    total += value;
    if (!Number.isSafeInteger(total)) return null;
  }
  return total;
}

export function pairedMetric(input: {
  key: string;
  label: string;
  dimension?: ProviderComparisonRow["dimension"];
  unit?: ProviderComparisonRow["unit"];
  native: number | null | undefined;
  matomo: number | null | undefined;
  context?: string[];
  limits?: string[];
}): ProviderComparisonRow {
  const clean = (value: number | null | undefined) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0
      ? value
      : null;
  const native = clean(input.native);
  const matomo = clean(input.matomo);
  const context = input.context ?? [];
  const limits = input.limits ?? [];
  const reasons = [...new Set([...context, ...limits])];
  const status =
    native === null || matomo === null
      ? "missing"
      : context.length
        ? "non_comparable"
        : limits.length
          ? "limited"
          : "comparable";
  if (native === null) reasons.push("NATIVE_MEASUREMENT_UNAVAILABLE");
  if (matomo === null) reasons.push("MATOMO_MEASUREMENT_UNAVAILABLE");
  let delta = null;
  if (status === "comparable" && native !== null && matomo !== null) {
    const absolute = native - matomo;
    const relative = matomo === 0 ? null : absolute / matomo;
    if (
      relative !== null &&
      matomo >= 20 &&
      input.unit === "count" &&
      Math.abs(relative) >= 0.2
    )
      reasons.push("LARGE_OBSERVED_DIFFERENCE");
    delta = {
      absolute,
      relative,
      ...(input.unit === "ratio" && { percentagePoints: absolute * 100 }),
    };
  }
  return {
    key: input.key,
    label: input.label,
    dimension: input.dimension ?? "metric",
    ...(input.unit && { unit: input.unit }),
    native,
    matomo,
    status,
    reasons,
    delta,
  };
}

export function matchFields(rows: SavedMatomoRow[], metric: SavedMatomoMetric) {
  const active = rows.filter((row) => !row.deleted);
  return active.length === 1 ? (active[0]!.metrics[metric] ?? null) : null;
}

function fetchedAfterClose(
  stamp: string | null,
  day: string,
  zone: string,
  now: Date,
) {
  if (!stamp) return false;
  const checkedAt = new Date(stamp);
  return checkedAt <= now && siteToday(zone, checkedAt) > day;
}

/** A saved closed scalar response can establish a measurement for an exact method.
 * The audit receipt timestamp describes the import check, not when the provider
 * observed the closed period. Table receipts cannot establish numeric coverage.
 */
export function hasMatomoEvidence(
  rows: SavedMatomoRow[],
  dataset: SavedMatomoDataset,
  date: string,
  now: Date,
) {
  const active = rows.filter((row) => !row.deleted);
  if (active.length !== 1) return false;
  const row = active[0]!;
  if (
    row.limitations.some((reason) =>
      /TRUNCAT|PENDING|MISSING|FAIL|RETENTION/i.test(reason),
    )
  )
    return false;
  if (!fetchedAfterClose(row.sourceUpdatedAt, date, dataset.timezone, now))
    return false;
  return (
    row.complete ||
    (dataset.kind === "marketing" &&
      row.label === "site:all" &&
      ["VisitsSummary.get", "Actions.get"].includes(row.reportMethod))
  );
}

export function reportDaysWithValues({
  dates,
  dataset,
  visits,
  actions,
  now,
}: {
  dates: string[];
  dataset: SavedMatomoDataset;
  visits: SavedHistorySourcePage;
  actions: SavedHistorySourcePage;
  now: Date;
}) {
  const visitsByDate = groupEvidenceBy(visits.rows, (row) => row.date);
  const actionsByDate = groupEvidenceBy(actions.rows, (row) => row.date);
  return new Map(
    dates.map((date) => {
      const visitRows = visitsByDate.get(date) ?? [];
      const actionRows = actionsByDate.get(date) ?? [];
      const visitEvidence = hasMatomoEvidence(visitRows, dataset, date, now);
      const actionEvidence = hasMatomoEvidence(actionRows, dataset, date, now);
      // Keep distinct report methods and prefer known pageview definitions to proxy action counts.
      const actionPageviews = matchFields(actionRows, "pageviews");
      const visitPageviews = matchFields(visitRows, "pageviews");
      const useAction =
        actionPageviews !== null &&
        (actionEvidence || visitPageviews === null || !visitEvidence);
      return [
        date,
        {
          sessions: matchFields(visitRows, "sessions"),
          pageviews: useAction ? actionPageviews : visitPageviews,
          pageviewMethod: useAction ? "Actions.get" : "VisitsSummary.get",
          visitors: matchFields(visitRows, "visitors"),
          duration: matchFields(visitRows, "visitDurationSeconds"),
          bounces: matchFields(visitRows, "bounceCount"),
          sessionEvidence:
            visitEvidence && matchFields(visitRows, "sessions") !== null,
          pageviewEvidence: useAction
            ? actionEvidence
            : visitEvidence && visitPageviews !== null,
        },
      ] as const;
    }),
  );
}
