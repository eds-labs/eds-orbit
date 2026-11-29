import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import {
  type AnalyticsBinding,
  type AnalyticsPeriod,
  type AnalyticsSummary,
  unavailableMatomoSummary,
} from "../../../platform/analytics/summary.ts";
import {
  connectionAccess,
  connectionVerified,
} from "../../../platform/connections/connections.ts";
import { assertModuleEnabled } from "../../../platform/modules/enforcement.ts";
import { actorScope } from "../../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../../platform/tenancy/module-roles.ts";
import {
  authorize,
  PROJECT_READ,
} from "../../../platform/tenancy/permissions.ts";
import { data, DomainError } from "../../../shared.ts";
import { summarizeMetrics } from "./metric-report.ts";

type Row = { id: string; version: number; data: unknown; updatedAt: Date };
const supported = ["VisitsSummary.get", "Actions.get", "Goals.get"];

/** Preserve source/report/site denominators; never infer organic from all traffic. */
export function summarizeImportedMatomo(
  rows: Row[],
  period: AnalyticsPeriod,
): AnalyticsSummary {
  const result = unavailableMatomoSummary("MATOMO_ALL_TRAFFIC_NOT_ORGANIC");
  result.warnings.push(
    "MATOMO_ORGANIC_DURATION_BOUNCE_AND_ENTRY_PAGES_UNAVAILABLE",
    "MATOMO_PROJECT_SITES_NOT_MAPPED_TO_GSC_PROPERTY",
  );
  const eligible = rows.filter((row) => {
    const d = data(row);
    return (
      d.source === "matomo" &&
      d.synthetic === false &&
      !d.segment &&
      supported.includes(d.reportMethod) &&
      typeof d.date === "string" &&
      d.date >= period.startDate &&
      d.date <= period.endDate
    );
  });
  if (!eligible.length) {
    result.warnings.push("MATOMO_NO_IMPORTED_DATA");
    return result;
  }
  const expectedDays =
    (Date.parse(period.endDate) - Date.parse(period.startDate)) / 86400000 + 1;
  const groups = summarizeMetrics(eligible);
  result.available = true;
  result.groups = groups.slice(0, 10).map((g) => {
    const first = eligible.find((row) => data(row).accountId === g.accountId);
    return {
      siteId:
        typeof data(first).siteId === "number" ? data(first).siteId : null,
      report: g.report,
      timezone: typeof g.timezone === "string" ? g.timezone.slice(0, 80) : null,
      sessions: g.sessions,
      pageViews: g.pageviews,
      conversions: g.conversions,
      days: g.days,
      complete: g.complete && g.days === expectedDays,
      lastSyncedAt: Number.isFinite(Date.parse(g.freshness))
        ? g.freshness
        : null,
    };
  });
  if (groups.length > 10) result.warnings.push("MATOMO_GROUP_LIMIT");
  if (result.groups.some((g) => !g.complete))
    result.warnings.push("MATOMO_PARTIAL_PERIOD_OR_OVERLAPPING_REPORTS");
  // Only one report stream may supply a metric; reports are never summed together.
  const choose = (
    report: string,
    key: "sessions" | "pageViews" | "conversions",
  ) => {
    const found = result.groups.filter((g) => g.report === report);
    return found.length === 1 && found[0]!.complete ? found[0]![key] : null;
  };
  const sites = new Set(
    eligible.map((r) =>
      JSON.stringify([data(r).connectorId, data(r).siteId, data(r).timezone]),
    ),
  );
  if (sites.size === 1 && groups.length <= 10) {
    result.metrics.sessions = choose("VisitsSummary.get", "sessions");
    result.metrics.pageViews = choose("Actions.get", "pageViews");
    result.metrics.conversions = choose("Goals.get", "conversions");
  } else result.warnings.push("MATOMO_MULTIPLE_SITES_OR_TIMEZONES");
  result.dataThrough =
    eligible
      .map((r) => String(data(r).date))
      .sort()
      .at(-1) ?? null;
  result.lastSyncedAt =
    result.groups
      .map((g) => g.lastSyncedAt)
      .filter((v): v is string => v !== null)
      .sort()
      .at(-1) ?? null;
  return result;
}

export async function canReadImportedMatomoSummary(
  tx: DbTx,
  scope: Scope,
  binding?: AnalyticsBinding,
): Promise<boolean> {
  const current = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!current) return false;
  try {
    await assertModuleEnabled(tx, current, "marketing");
    authorize(moduleScope(current, "marketing"), PROJECT_READ);
    if (!binding) return true;
    const connector = await tx.entity.findFirst({
      where: {
        workspaceId: current.workspaceId,
        projectId: current.projectId,
        kind: "connectors",
        id: binding.connectionId,
      },
    });
    const config = data(connector);
    return (
      config.provider === "matomo" &&
      connectionVerified(config.status) &&
      Number(config.siteId) === binding.siteId &&
      Boolean(await connectionAccess(tx, current, config).catch(() => null))
    );
  } catch (error) {
    if (
      error instanceof DomainError &&
      ["MODULE_DISABLED", "MODULE_NOT_AVAILABLE", "FORBIDDEN"].includes(
        error.code,
      )
    )
      return false;
    throw error;
  }
}

export async function readImportedMatomoSummary(
  tx: DbTx,
  scope: Scope,
  period: AnalyticsPeriod,
  binding?: AnalyticsBinding,
): Promise<AnalyticsSummary> {
  if (!(await canReadImportedMatomoSummary(tx, scope, binding)))
    return unavailableMatomoSummary("MATOMO_MODULE_UNAVAILABLE");
  const rows = await tx.entity.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      kind: "metrics",
      AND: [
        { data: { path: ["source"], equals: "matomo" } },
        { data: { path: ["synthetic"], equals: false } },
        ...(binding
          ? [
              { data: { path: ["connectorId"], equals: binding.connectionId } },
              { data: { path: ["siteId"], equals: binding.siteId } },
              { data: { path: ["segment"], equals: "organic_search" } },
            ]
          : []),
        { data: { path: ["date"], gte: period.startDate } },
        { data: { path: ["date"], lte: period.endDate } },
        {
          OR: (binding
            ? [...supported, "Actions.getEntryPageUrls"]
            : supported
          ).map((method) => ({
            data: { path: ["reportMethod"], equals: method },
          })),
        },
      ],
    },
    orderBy: { id: "asc" },
    take: 1001,
    select: { id: true, version: true, data: true, updatedAt: true },
  });
  const result = binding
    ? summarizeOrganicMatomo(rows.slice(0, 1000), period)
    : summarizeImportedMatomo(rows.slice(0, 1000), period);
  if (rows.length > 1000) {
    result.warnings.push("MATOMO_ROW_LIMIT");
    if (binding) {
      result.metrics.organicVisits = result.metrics.organicConversionRate =
        null;
      result.metrics.organicVisitors =
        result.metrics.bounceRate =
        result.metrics.averageVisitDuration =
          null;
    }
    result.groups = result.groups.map((group) => ({
      ...group,
      complete: false,
    }));
    result.metrics.sessions =
      result.metrics.pageViews =
      result.metrics.conversions =
        null;
  }
  if (!(await canReadImportedMatomoSummary(tx, scope, binding)))
    return unavailableMatomoSummary("MATOMO_MODULE_UNAVAILABLE");
  return result;
}

export function summarizeOrganicMatomo(
  rows: Row[],
  period: AnalyticsPeriod,
): AnalyticsSummary {
  const result = unavailableMatomoSummary("MATOMO_SEARCH_REFERRER_SEGMENT");
  const organic = rows
    .map((row) => data(row))
    .filter((row) => row.segment === "organic_search");
  const days =
    (Date.parse(period.endDate) - Date.parse(period.startDate)) / 86_400_000 +
    1;
  const timezones = new Set(organic.map((row) => row.timezone));
  const from = (method: string) =>
    organic.filter((row) => row.reportMethod === method);
  const groups = ["VisitsSummary.get", "Actions.get", "Goals.get"] as const;
  const coverage = (rows: ReturnType<typeof from>) =>
    timezones.size === 1 &&
    rows.length === days &&
    new Set(rows.map((row) => row.date)).size === days;
  const total = (rows: ReturnType<typeof from>, name: string) =>
    coverage(rows) && rows.every((row) => typeof row[name] === "number")
      ? rows.reduce((sum, row) => sum + Number(row[name]), 0)
      : null;
  const visits = from("VisitsSummary.get");
  const actions = from("Actions.get");
  const goals = from("Goals.get");
  const sessions = total(visits, "sessions");
  const bounces = total(visits, "bounceCount");
  const duration = total(visits, "visitDurationSeconds");
  const converted = total(goals, "convertedSessions");
  result.available = organic.length > 0;
  result.metrics.organicVisits = sessions;
  result.metrics.sessions = sessions;
  result.metrics.organicVisitors =
    days === 1 ? total(visits, "uniqueVisitors") : null;
  result.metrics.bounceRate =
    sessions && bounces !== null ? bounces / sessions : null;
  result.metrics.averageVisitDuration =
    sessions && duration !== null ? duration / sessions : null;
  result.metrics.pageViews = total(actions, "pageviews");
  result.metrics.conversions = total(goals, "conversions");
  result.metrics.organicConversionRate =
    sessions && converted !== null ? converted / sessions : null;
  const newest = (items: ReturnType<typeof from>, field: string) =>
    items
      .map((row) => row[field])
      .filter((value): value is string => typeof value === "string")
      .sort()
      .at(-1) ?? null;
  result.dataThrough = newest(organic, "date");
  result.lastSyncedAt = newest(organic, "providerFetchedAt");
  result.groups = groups.flatMap((report) => {
    const items = from(report);
    return items.length
      ? [
          {
            siteId: Number(items[0]!.siteId),
            report,
            timezone:
              timezones.size === 1
                ? String(items[0]!.timezone).slice(0, 80)
                : null,
            sessions: total(items, "sessions"),
            pageViews: total(items, "pageviews"),
            conversions: total(items, "conversions"),
            days: new Set(items.map((item) => item.date)).size,
            complete: coverage(items),
            lastSyncedAt: newest(items, "providerFetchedAt"),
          },
        ]
      : [];
  });
  const pages = new Map<string, number>();
  if (timezones.size === 1) {
    for (const item of from("Actions.getEntryPageUrls")) {
      const url = URL.parse(String(item.campaign));
      if (
        !url ||
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        typeof item.entryVisits !== "number"
      )
        continue;
      url.search = "";
      url.hash = "";
      pages.set(url.href, (pages.get(url.href) ?? 0) + item.entryVisits);
    }
  }
  result.landingPages = [...pages]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 10)
    .map(([page, sessions]) => ({ page, sessions }));
  result.warnings.push(
    "MATOMO_SITE_DATES_TRACKING_AND_CONSENT_DIFFER_FROM_GOOGLE",
    "MATOMO_LANDING_PAGE_COUNTS_FROM_RETURNED_IMPORT_ROWS",
  );
  if (days !== 1)
    result.warnings.push(
      "MATOMO_DAILY_UNIQUE_VISITORS_CANNOT_BE_ADDED_ACROSS_DAYS",
    );
  if (!coverage(visits))
    result.warnings.push("MATOMO_ORGANIC_IMPORT_PARTIAL_OR_MISSING");
  return result;
}
