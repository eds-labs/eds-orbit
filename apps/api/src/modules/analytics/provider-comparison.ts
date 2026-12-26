import { scoped } from "../../../../../packages/db/src/index.ts";
import type {
  ProviderComparisonRow,
  ProviderComparisonV2,
  SavedMatomoRow,
} from "../../../../../packages/module-contracts/src/analytics-provider-comparison.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { AnalyticsReportRow } from "../../../../../packages/analytics-store/src/reporting.ts";
import type { SavedHistorySourcePage } from "../../platform/analytics/history-source.ts";
import { analyticsMetricDefinition, siteToday } from "./report-contract.ts";
import {
  analyticsConfigurationQuality,
  withAuthorizedAnalyticsStore,
} from "./reports.ts";
import {
  calendarDates,
  openSavedMatomoDataset,
  savedMatomoWindow,
} from "./saved-matomo.ts";
import {
  groupEvidenceBy,
  hasMatomoEvidence,
  pairedMetric,
  reportDaysWithValues,
  sumMeasured,
} from "./provider-comparison-calculation.ts";

export const providerComparisonQuery = savedMatomoWindow.safeExtend({
  metricDefinition: analyticsMetricDefinition.default("orbit-native-v2"),
});
const pageLimit = 200;
const summaryCap = 2_000;
const detailsCap = 1_000;

type OpenDataset = Awaited<ReturnType<typeof openSavedMatomoDataset>>;
type NativeStore = Parameters<
  Parameters<typeof withAuthorizedAnalyticsStore>[2]
>[0];

async function readMethod(
  dataset: OpenDataset,
  reportMethod: string,
  cap: number,
) {
  const first = await dataset.read({
    reportMethod,
    limit: pageLimit,
    offset: 0,
  });
  const rows = [...first.rows];
  let changed = false;
  for (
    let offset = first.rows.length;
    offset < Math.min(first.totalRows, cap);
  ) {
    const next = await dataset.read({ reportMethod, limit: pageLimit, offset });
    if (
      !next.rows.length ||
      next.totalRows !== first.totalRows ||
      next.dataThrough !== first.dataThrough ||
      next.lastCheckedAt !== first.lastCheckedAt
    ) {
      changed = true;
      break;
    }
    rows.push(...next.rows);
    offset += next.rows.length;
  }
  return { ...first, rows, bounded: first.totalRows > cap || changed, changed };
}

function rowByKey(rows: AnalyticsReportRow[]) {
  return new Map(rows.map((row) => [row.key, row]));
}

function currencyNeutralDetails(
  dimension: "source" | "landing",
  nativeRows: AnalyticsReportRow[],
  matomoPages: Array<SavedHistorySourcePage & { bounded: boolean }>,
  context: string[],
) {
  const counterpart = matomoPages
    .flatMap((page) => page.rows)
    .filter((row) => !row.deleted);
  const byNative = new Map(nativeRows.map((row) => [row.label, row]));
  const grouped = groupEvidenceBy(
    counterpart,
    (row) => row.reportMethod + ":" + row.label,
  );
  const results: ProviderComparisonRow[] = [];
  const paired = new Set<string>();
  for (const [key, values] of grouped) {
    const row = values[0]!;
    // An exact URL or stable source key needs no change of domain or attribution.
    const native = byNative.get(row.label);
    if (native) paired.add(native.key);
    const duplicateDays =
      new Set(values.map((value) => value.date)).size !== values.length;
    const value = duplicateDays
      ? null
      : sumMeasured(
          values.map((entry) =>
            dimension === "landing"
              ? entry.metrics.entryVisits
              : entry.metrics.sessions,
          ),
        );
    results.push(
      pairedMetric({
        key: dimension + ":" + key,
        label: row.label,
        dimension,
        native: native?.sessions,
        matomo: value,
        unit: "count",
        context: [
          ...context,
          dimension === "source"
            ? "SOURCE_TAXONOMIES_DIFFER"
            : "LANDING_SESSION_RULES_DIFFER",
        ],
        limits: matomoPages.some((page) => page.bounded)
          ? ["DETAIL_ROWS_BOUNDED"]
          : [],
      }),
    );
  }
  for (const row of nativeRows) {
    if (paired.has(row.key)) continue;
    results.push(
      pairedMetric({
        key: dimension + ":native:" + row.key,
        label: row.label,
        dimension,
        native: row.sessions,
        matomo: null,
        unit: "count",
        context,
        limits: ["NO_EXACT_DETAIL_MATCH"],
      }),
    );
  }
  return results;
}

function goalRows(
  dates: string[],
  page: SavedHistorySourcePage & { bounded: boolean },
  dataset: OpenDataset,
  nativeGoals: Awaited<ReturnType<NativeStore["readConversions"]>>["goals"],
  context: string[],
  now: Date,
) {
  const goals = new Map(
    nativeGoals.map((goal) => [goal.goalId + ":" + goal.goalRevision, goal]),
  );
  const groups = groupEvidenceBy(
    page.rows.filter((row) => !row.deleted && row.externalGoalId),
    (row) =>
      [
        row.externalGoalId,
        row.nativeGoal?.id ?? "",
        row.nativeGoal?.revision ?? "",
      ].join(":"),
  );
  const results: ProviderComparisonRow[] = [];
  for (const [key, values] of groups) {
    const sample = values[0]!;
    const mapping = sample.nativeGoal;
    const nativeGoal = mapping
      ? goals.get(mapping.id + ":" + mapping.revision)
      : undefined;
    const rowsByDate = groupEvidenceBy(values, (row) => row.date);
    const observed = sumMeasured(values.map((row) => row.metrics.conversions));
    const native =
      nativeGoal &&
      !nativeGoal.serverRequired &&
      nativeGoal.classification !== "macro"
        ? (nativeGoal.measurement?.outcomes ??
          nativeGoal.browserObservedConversions)
        : null;
    const complete =
      !page.bounded &&
      dates.every((day) =>
        hasMatomoEvidence(rowsByDate.get(day) ?? [], dataset.dataset, day, now),
      );
    results.push(
      pairedMetric({
        key: "goal:" + key,
        label: nativeGoal?.name ?? sample.label,
        dimension: "goal",
        native,
        matomo: rowsByDate.size === values.length ? observed : null,
        unit: "count",
        context: [
          ...context,
          ...(!mapping || !nativeGoal
            ? ["EQUIVALENT_GOAL_MAPPING_REQUIRED"]
            : ["GOAL_COUNTING_RULE_UNVERIFIED"]),
        ],
        limits: [...(!complete ? ["MATOMO_GOAL_COVERAGE_UNCONFIRMED"] : [])],
      }),
    );
  }
  return results;
}

export async function readProviderComparison(
  scope: Scope,
  siteId: string,
  input: unknown,
): Promise<ProviderComparisonV2> {
  const query = providerComparisonQuery.parse(input);
  const now = new Date();
  const dates = calendarDates(query.startDate, query.endDate);
  const { site, result } = await withAuthorizedAnalyticsStore(
    scope,
    siteId,
    async (store, tenant, site) => {
      const dataset = await openSavedMatomoDataset(scope, siteId, query, store);
      const [matomoBounds] = await scoped(
        scope.workspaceId,
        scope.projectId,
        (tx) =>
          tx.$queryRaw<Array<{ start: Date; end: Date }>>`
        SELECT ${query.startDate}::date::timestamp AT TIME ZONE ${dataset.dataset.timezone} AS start,
          (${query.endDate}::date + 1)::timestamp AT TIME ZONE ${dataset.dataset.timezone} AS "end"`,
      );
      const filters =
        query.segment === "organic_search" ? { source: "organic_search" } : {};
      const nativeInput = {
        startDate: query.startDate,
        endDate: query.endDate,
        timezone: site.timezone,
        metricDefinition: query.metricDefinition,
        filters,
        limit: pageLimit,
      };
      const [
        rawReport,
        evidence,
        nativeSources,
        nativeLandings,
        conversions,
        browserGoals,
      ] = await Promise.all([
        store.readReport(tenant, { ...nativeInput, dimension: "date" }),
        store.readDataQuality(tenant, {
          startDate: query.startDate,
          endDate: query.endDate,
          timezone: site.timezone,
          metricDefinition: query.metricDefinition,
        }),
        store.readReport(tenant, { ...nativeInput, dimension: "source" }),
        store.readReport(tenant, { ...nativeInput, dimension: "entry" }),
        store.readConversions(tenant, {
          ...nativeInput,
          dimension: "date",
          conversionDefinition: "orbit-conversions-v2",
        }),
        store.readConversions(tenant, {
          ...nativeInput,
          dimension: "date",
          ...(query.metricDefinition === "orbit-native-v2" && {
            conversionDefinition: "orbit-conversions-v2" as const,
            conversionSource: "browser_observed" as const,
          }),
        }),
      ]);
      const remote = await store.getSite(tenant);
      const report = remote
        ? analyticsConfigurationQuality(rawReport, remote)
        : rawReport;
      const second =
        report.totalRows > report.rows.length
          ? await store.readReport(tenant, {
              ...nativeInput,
              dimension: "date",
              offset: report.rows.length,
            })
          : null;
      const [visits, actions, referrers, engines, landings, goals] =
        await Promise.all([
          readMethod(dataset, "VisitsSummary.get", summaryCap),
          readMethod(dataset, "Actions.get", summaryCap),
          readMethod(dataset, "Referrers.getReferrerType", detailsCap),
          readMethod(dataset, "Referrers.getSearchEngines", detailsCap),
          readMethod(dataset, "Actions.getEntryPageUrls", detailsCap),
          readMethod(dataset, "Goals.get", summaryCap),
        ]);
      await dataset.check();

      const nativeDates = rowByKey([...report.rows, ...(second?.rows ?? [])]);
      const quality = new Map(evidence.days.map((row) => [row.date, row]));
      const matomoDates = reportDaysWithValues({
        dates,
        dataset: dataset.dataset,
        visits,
        actions,
        now,
      });
      const nativeToday = siteToday(site.timezone, now);
      const matomoToday = siteToday(dataset.dataset.timezone, now);
      const generalScope = [
        ...(site.timezone !== dataset.dataset.timezone
          ? ["TIMEZONE_MISMATCH"]
          : []),
        ...(site.trafficClass === "test"
          ? ["TEST_DATASET_NOT_COMPARABLE"]
          : []),
        ...(!dataset.websiteLinkVerified
          ? ["MATOMO_SITE_LINK_UNVERIFIED"]
          : []),
      ];
      const nativeHard = report.quality.reasons.filter((reason) =>
        /CONFIGURATION_STALE|TRACKING_DISABLED|RETENTION_LIMIT/.test(reason),
      );
      const observedZero = (date: string) =>
        quality.get(date)?.status === "observed_zero";
      const nativeDayLimits = (date: string) => {
        const row = quality.get(date);
        return [
          ...(row?.status === "observed" || row?.status === "observed_zero"
            ? []
            : ["NATIVE_DAY_COVERAGE_UNCONFIRMED"]),
          ...nativeHard,
          ...(second && second.dataThrough !== report.dataThrough
            ? ["NATIVE_REPORT_CHANGED"]
            : []),
        ];
      };
      const timeSeries = dates.map((date) => {
        const native = nativeDates.get(date);
        const matomo = matomoDates.get(date)!;
        const scopeForDay = [
          ...generalScope,
          ...(date >= nativeToday || date >= matomoToday
            ? ["OPEN_CALENDAR_DAY"]
            : []),
        ];
        return {
          date,
          sessions: pairedMetric({
            key: "sessions",
            label: "sessions",
            unit: "count",
            context: [...scopeForDay, "SESSION_DEFINITIONS_UNVERIFIED"],
            native: observedZero(date) ? 0 : native?.sessions,
            matomo: matomo.sessions,
            limits: [
              ...nativeDayLimits(date),
              ...(!matomo.sessionEvidence || visits.bounded
                ? ["MATOMO_SESSION_COVERAGE_UNCONFIRMED"]
                : []),
            ],
          }),
          pageviews: pairedMetric({
            key: "pageviews",
            label: "pageviews",
            unit: "count",
            context: scopeForDay,
            native: observedZero(date) ? 0 : native?.pageviews,
            matomo: matomo.pageviews,
            limits: [
              ...nativeDayLimits(date),
              ...(!matomo.pageviewEvidence || visits.bounded || actions.bounded
                ? ["MATOMO_PAGEVIEW_COVERAGE_UNCONFIRMED"]
                : []),
            ],
          }),
        };
      });
      const series = [...matomoDates.values()];
      const context = [
        ...generalScope,
        ...(query.endDate >= nativeToday || query.endDate >= matomoToday
          ? ["OPEN_CALENDAR_DAY"]
          : []),
      ];
      const windowLimits = [...new Set(dates.flatMap(nativeDayLimits))];
      const nativeZero = dates.every(observedZero);
      const nativeHasObservations =
        report.quality.coverage.totalEvents > 0 && nativeDates.size > 0;
      const sessions = sumMeasured(series.map((day) => day.sessions));
      const duration = sumMeasured(series.map((day) => day.duration));
      const bounces = sumMeasured(series.map((day) => day.bounces));
      const ratios = sessions !== null && sessions > 0;
      const rows = [
        pairedMetric({
          key: "sessions",
          label: "sessions",
          unit: "count",
          context: [...context, "SESSION_DEFINITIONS_UNVERIFIED"],
          native: nativeZero
            ? 0
            : nativeHasObservations
              ? report.metrics.sessions
              : null,
          matomo: sessions,
          limits: [
            ...windowLimits,
            ...(!series.every((day) => day.sessionEvidence) || visits.bounded
              ? ["MATOMO_SESSION_COVERAGE_UNCONFIRMED"]
              : []),
          ],
        }),
        pairedMetric({
          key: "pageviews",
          label: "pageviews",
          unit: "count",
          context,
          native: nativeZero
            ? 0
            : nativeHasObservations
              ? report.metrics.pageviews
              : null,
          matomo: sumMeasured(series.map((day) => day.pageviews)),
          limits: [
            ...windowLimits,
            ...(!series.every((day) => day.pageviewEvidence) ||
            visits.bounded ||
            actions.bounded
              ? ["MATOMO_PAGEVIEW_COVERAGE_UNCONFIRMED"]
              : []),
            ...(new Set(
              series
                .filter((day) => day.pageviews !== null)
                .map((day) => day.pageviewMethod),
            ).size > 1
              ? ["MATOMO_PAGEVIEW_METHODS_MIXED"]
              : []),
          ],
        }),
        pairedMetric({
          key: "visitors",
          label: "visitors",
          unit: "count",
          native: report.metrics.visitors,
          matomo: series.length === 1 ? series[0]!.visitors : null,
          context: [...context, "VISITOR_IDENTITY_MODELS_DIFFER"],
          limits:
            series.length > 1 ? ["MATOMO_DAILY_UNIQUES_NOT_ADDITIVE"] : [],
        }),
        pairedMetric({
          key: "averageDurationSeconds",
          label: "averageDurationSeconds",
          unit: "seconds",
          native: report.metrics.averageDurationSeconds,
          matomo: ratios && duration !== null ? duration / sessions : null,
          context: [...context, "DURATION_MEASUREMENT_DIFFERS"],
        }),
        pairedMetric({
          key: "bounceRate",
          label: "bounceRate",
          unit: "ratio",
          native: report.metrics.bounceRate,
          matomo:
            ratios && bounces !== null && bounces <= sessions
              ? bounces / sessions
              : null,
          context: [...context, "BOUNCE_DENOMINATORS_DIFFER"],
        }),
        pairedMetric({
          key: "confirmedConversions",
          label: "confirmedConversions",
          unit: "count",
          native: conversions.conversionBreakdown?.byClass.macro.outcomes,
          matomo: null,
          context: [
            ...context,
            "CONFIRMED_OUTCOME_REQUIRES_EQUIVALENT_EVIDENCE",
          ],
        }),
        ...currencyNeutralDetails(
          "source",
          nativeSources.rows,
          [referrers, engines],
          context,
        ),
        ...currencyNeutralDetails(
          "landing",
          nativeLandings.rows,
          [landings],
          context,
        ),
        ...goalRows(
          dates,
          goals,
          dataset,
          browserGoals.goals,
          context.concat(windowLimits),
          now,
        ),
      ];
      const allMethods = [visits, actions, referrers, engines, landings, goals];
      const newest = (key: "dataThrough" | "lastCheckedAt") =>
        allMethods
          .map((page) => page[key])
          .filter((value): value is string => value !== null)
          .sort()
          .at(-1) ?? null;
      const matomoMissingDays = dates.filter((date) => {
        const day = matomoDates.get(date)!;
        return day.sessions === null && day.pageviews === null;
      });
      return {
        source: "orbit-native-vs-matomo" as const,
        metricDefinition: "orbit-provider-comparison-v2" as const,
        segment: query.segment,
        period: {
          startDate: query.startDate,
          endDate: query.endDate,
          nativeTimezone: site.timezone,
          matomoTimezone: dataset.dataset.timezone,
          nativeStart: report.period.start,
          nativeEnd: report.period.end,
          matomoStart: matomoBounds!.start.toISOString(),
          matomoEnd: matomoBounds!.end.toISOString(),
        },
        native: {
          metricDefinition: report.metricDefinition,
          dataThrough: report.dataThrough,
          quality: report.quality,
        },
        matomo: {
          dataset: dataset.dataset,
          dataThrough: newest("dataThrough"),
          lastCheckedAt: newest("lastCheckedAt"),
          quality: {
            status: !allMethods.some((page) => page.totalRows)
              ? ("empty" as const)
              : series.every(
                    (day) => day.sessionEvidence && day.pageviewEvidence,
                  ) && !allMethods.some((page) => page.bounded)
                ? ("observed" as const)
                : ("partial" as const),
            reasons: [
              "STORED_MATOMO_FACTS_ONLY",
              "CONSENT_RULES_NOT_VERIFIED",
              ...(matomoMissingDays.length ? ["IMPORT_DAYS_MISSING"] : []),
              ...(allMethods.some((page) => page.bounded)
                ? ["SAVED_REPORT_WINDOW_BOUNDED"]
                : []),
              ...(allMethods.some((page) => page.changed)
                ? ["SAVED_REPORT_CHANGED"]
                : []),
            ],
            missingDays: matomoMissingDays,
          },
        },
        rows,
        timeSeries,
      };
    },
  );
  return { site, ...result };
}
