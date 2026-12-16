import { Prisma, type DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import type {
  AnalyticsBinding,
  AnalyticsPeriod,
  AnalyticsSummaryState,
  OrganicAnalyticsBinding,
  OrganicAnalyticsCatalog,
  OrganicAnalyticsContribution,
  OrganicAnalyticsGoalFact,
} from "../../../platform/analytics/summary.ts";
import { data, hash } from "../../../shared.ts";
import { matomoScheduleInput } from "./matomo-schedule.ts";
import { matomoWindowDates } from "./matomo-sync-data.ts";
import {
  importedMatomoAccess,
  latestOrganicMatomoReceiptError,
  readImportedMatomoSummary,
} from "./seo-summary.ts";

const organicAttribution = "organic_search_visit";
const validCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

type OrganicGoal = { id: number; name: string };
type OrganicGoalRow = {
  date: string;
  goalId: number | null;
  count: number | null;
  conversions: number | null;
};

export function matomoGoalMeasurements(
  goals: OrganicGoal[],
  dates: string[],
  rows: OrganicGoalRow[],
): OrganicAnalyticsGoalFact[] {
  const measurements = new Map<string, OrganicGoalRow | null>();
  const rowKey = (date: string, goalId: number | null) =>
    date + ":" + (goalId ?? "visits");
  for (const row of rows) {
    const key = rowKey(row.date, row.goalId);
    measurements.set(key, measurements.has(key) ? null : row);
  }
  return goals.map(({ id }) => {
    let visits = 0;
    let convertedVisits = 0;
    let conversions = 0;
    let allEventsKnown = true;
    const missingDays = dates.filter((date) => {
      const denominator = measurements.get(rowKey(date, null))?.count;
      const goal = measurements.get(rowKey(date, id));
      if (
        !validCount(denominator) ||
        !validCount(goal?.count) ||
        goal.count > denominator
      )
        return true;
      visits += denominator;
      convertedVisits += goal.count;
      if (validCount(goal.conversions)) conversions += goal.conversions;
      else allEventsKnown = false;
      return false;
    });
    const covered = dates.length - missingDays.length;
    return {
      externalGoalId: String(id),
      visits: covered ? visits : null,
      convertedVisits: covered ? convertedVisits : null,
      conversions: covered && allEventsKnown ? conversions : null,
      rate:
        covered === dates.length && visits > 0
          ? convertedVisits / visits
          : null,
      coverage: {
        expectedDays: dates.length,
        importedDays: covered,
        missingDays,
      },
    };
  });
}

async function matomoOrganicTarget(
  tx: DbTx,
  scope: Scope,
  binding: OrganicAnalyticsBinding,
) {
  const numeric = {
    connectionId: binding.connectionId ?? "",
    siteId: Number(binding.siteId),
  };
  const blank = (code: string, state: AnalyticsSummaryState) => ({
    numeric,
    schedule: null,
    catalog: {
      state,
      timezone: null,
      version: null,
      comparisonKey: null,
      attribution: null,
      goals: [],
      warnings: [code],
    } satisfies OrganicAnalyticsCatalog,
  });
  if (binding.provider === "native" || !binding.connectionId || !Number.isSafeInteger(numeric.siteId) || numeric.siteId <= 0)
    return blank("MATOMO_CONNECTION_OR_SITE_NOT_MAPPED", "unconfigured");
  const access = await importedMatomoAccess(tx, scope, numeric);
  if (access.issue) return blank(access.issue.code, access.issue.state);
  const scopeFilter = {
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
  };
  const row = await tx.entity.findFirst({
    where: { ...scopeFilter, kind: "matomo_schedules" },
    select: { id: true, data: true },
  });
  const settings = data(row);
  const parsed = matomoScheduleInput.safeParse(
    Object.fromEntries(
      Object.keys(matomoScheduleInput.shape).map((field) => [
        field,
        settings[field],
      ]),
    ),
  );
  const schedule =
    parsed.success &&
    parsed.data.connectorId === numeric.connectionId &&
    parsed.data.siteId === numeric.siteId
      ? parsed.data
      : null;
  const tracking = schedule?.organicSearch
    ? schedule.organicGoalTracking
    : null;
  const after = await importedMatomoAccess(tx, scope, numeric);
  if (after.issue) return blank(after.issue.code, after.issue.state);
  if (access.connectorVersion !== after.connectorVersion)
    return blank("MATOMO_CONNECTION_CHANGED", "permission_denied");
  const lastError = await latestOrganicMatomoReceiptError(
    tx,
    scope,
    numeric,
    after.connectorVersion!,
  );
  if (lastError === "MATOMO_AUTHENTICATION_FAILED")
    return blank(lastError, "auth_error");
  if (lastError === "MATOMO_PERMISSION_DENIED")
    return blank(lastError, "permission_denied");
  return {
    numeric,
    schedule,
    catalog: {
      state: "complete",
      timezone: schedule?.siteTimezone ?? null,
      comparisonKey: hash([
        "matomo",
        numeric,
        schedule?.siteTimezone,
        schedule?.currency,
        organicAttribution,
      ]),
      version: hash([numeric, access.connectorVersion, row?.id, schedule]),
      attribution: organicAttribution,
      goals:
        tracking?.goals.map(({ id, name }) => ({
          externalGoalId: String(id),
          label: name.replace(/\p{C}/gu, "").trim() || String(id),
        })) ?? [],
      warnings: [
        ...(!schedule
          ? ["MATOMO_ORGANIC_SCHEDULE_NOT_CONFIGURED_FOR_SITE"]
          : []),
        ...(!tracking ? ["MATOMO_ORGANIC_GOALS_NOT_CONFIGURED"] : []),
      ],
    } satisfies OrganicAnalyticsCatalog,
  };
}

async function goalMeasurements(
  tx: DbTx,
  scope: Scope,
  binding: AnalyticsBinding,
  schedule: NonNullable<
    Awaited<ReturnType<typeof matomoOrganicTarget>>["schedule"]
  >,
  ids: string[],
  period: AnalyticsPeriod,
) {
  const tracking = schedule.organicGoalTracking;
  const goals = schedule.organicSearch
    ? (tracking?.goals.filter((goal) => ids.includes(String(goal.id))) ?? [])
    : [];
  if (!tracking || !goals.length) return [];
  const dates = matomoWindowDates(period);
  const firstDay =
    tracking.since > period.startDate ? tracking.since : period.startDate;
  if (firstDay > period.endDate)
    return matomoGoalMeasurements(goals, dates, []);
  const rows = await tx.entity.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      kind: "metrics",
      AND: [
        { data: { path: ["source"], equals: "matomo" } },
        { data: { path: ["synthetic"], equals: false } },
        { data: { path: ["connectorId"], equals: binding.connectionId } },
        { data: { path: ["siteId"], equals: binding.siteId } },
        { data: { path: ["timezone"], equals: schedule.siteTimezone } },
        { data: { path: ["currency"], equals: schedule.currency } },
        { data: { path: ["segment"], equals: "organic_search" } },
        { data: { path: ["date"], gte: firstDay } },
        { data: { path: ["date"], lte: period.endDate } },
        {
          OR: [
            { data: { path: ["missingFromLatest"], equals: Prisma.AnyNull } },
            { data: { path: ["missingFromLatest"], equals: false } },
          ],
        },
        {
          OR: [
            { data: { path: ["reportMethod"], equals: "VisitsSummary.get" } },
            {
              AND: [
                { data: { path: ["reportMethod"], equals: "Goals.get" } },
                {
                  OR: goals.map(({ id }) => ({
                    data: { path: ["goalId"], equals: id },
                  })),
                },
              ],
            },
          ],
        },
      ],
    },
    select: { data: true },
    orderBy: { id: "asc" },
    take: (goals.length + 1) * dates.length + 1,
  });
  // Extra rows make at least one daily key ambiguous. Discard rather than
  // selecting an arbitrary subset whose duplicate may fall beyond the limit.
  if (rows.length > (goals.length + 1) * dates.length)
    return matomoGoalMeasurements(goals, dates, []);
  return matomoGoalMeasurements(
    goals,
    dates,
    rows.map((row) => {
      const value = data(row);
      const visits = value.reportMethod === "VisitsSummary.get";
      const confirmed = visits || value.goalsConfigured === true;
      const count = visits ? value.sessions : value.convertedSessions;
      return {
        date: value.date,
        goalId: visits ? null : value.goalId,
        count: confirmed && validCount(count) ? count : null,
        conversions:
          confirmed && validCount(value.conversions) ? value.conversions : null,
      };
    }),
  );
}

async function entryPageCoverage(
  tx: DbTx,
  scope: Scope,
  binding: AnalyticsBinding,
  period: AnalyticsPeriod,
  timezone: string,
  currency?: string,
) {
  const rows = await tx.$queryRaw<Array<{ date: string }>>(Prisma.sql`
    SELECT DISTINCT metadata->>'date' AS date
    FROM "AuditEvent"
    WHERE "workspaceId" = ${scope.workspaceId}::uuid
      AND "projectId" = ${scope.projectId}::uuid
      AND "resourceId" = ${binding.connectionId}
      AND action = 'matomo.report_imported'
      AND metadata->>'siteId' = ${String(binding.siteId)}
      AND metadata->>'timezone' = ${timezone}
      AND metadata->>'segment' = 'organic_search'
      AND metadata->>'method' = 'Actions.getEntryPageUrls'
      AND metadata->>'date' BETWEEN ${period.startDate} AND ${period.endDate}
      ${currency ? Prisma.sql`AND metadata->>'currency' = ${currency}` : Prisma.empty}
  `);
  const dates = matomoWindowDates(period);
  const seen = new Set(rows.map(({ date }) => date));
  return {
    expectedDays: dates.length,
    importedDays: dates.filter((date) => seen.has(date)).length,
    missingDays: dates.filter((date) => !seen.has(date)),
  };
}

export const matomoOrganicAnalytics: OrganicAnalyticsContribution = {
  async describe(tx, scope, binding) {
    return (await matomoOrganicTarget(tx, scope, binding)).catalog;
  },
  async read(tx, scope, binding, { period, page, goalIds, version }) {
    const { numeric, schedule, catalog } = await matomoOrganicTarget(
      tx,
      scope,
      binding,
    );
    if (catalog.version !== version) return null;
    const [summary, goals] = await Promise.all([
      readImportedMatomoSummary(tx, scope, period, numeric, {
        page,
        timezone: schedule?.siteTimezone,
        currency: schedule?.currency,
      }),
      schedule && goalIds.length
        ? goalMeasurements(tx, scope, numeric, schedule, goalIds, period)
        : [],
    ]);
    const timezones = new Set(summary.groups.map((group) => group.timezone));
    const timezone =
      catalog.timezone ??
      (timezones.size === 1 ? (summary.groups[0]?.timezone ?? null) : null);
    const pageCoverage =
      timezone && summary.available
        ? await entryPageCoverage(
            tx,
            scope,
            numeric,
            period,
            timezone,
            schedule?.currency,
          )
        : null;
    const after = await matomoOrganicTarget(tx, scope, binding);
    if (after.catalog.version !== version) return null;
    return {
      metricDefinition: "matomo-import-v1",
      state: summary.state ?? "not_imported",
      visits: summary.metrics.organicVisits ?? null,
      pageViews: summary.metrics.pageViews,
      conversions: summary.metrics.conversions,
      conversionRate: summary.metrics.organicConversionRate ?? null,
      timezone,
      coverage: summary.coverage ?? null,
      pageCoverage,
      dataThrough: summary.dataThrough,
      landingPages: summary.landingPages.map(
        ({ page: url, sessions: visits }) => ({ url, visits }),
      ),
      goals: ["auth_error", "permission_denied", "unconfigured"].includes(
        summary.state ?? "",
      )
        ? []
        : goals,
      warnings: summary.warnings,
    };
  },
};
