import { Prisma, type DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import {
  type AnalyticsBinding,
  type AnalyticsPeriod,
  type AnalyticsSummary,
  type AnalyticsSummaryState,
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
const DAY_MS = 86_400_000;
const STALE_MS = 36 * 3_600_000;
const TOTAL_LIMIT = 300;
const DETAIL_LIMIT = 1000;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const daysOf = (period: AnalyticsPeriod) => {
  const start = Date.parse(period.startDate);
  const length = (Date.parse(period.endDate) - start) / DAY_MS + 1;
  return Array.from({ length }, (_, index) => day(start + index * DAY_MS));
};
const newest = (items: readonly Record<string, unknown>[], field: string) =>
  items
    .map((row) => row[field])
    .filter(
      (value): value is string => typeof value === "string" && value.length > 0,
    )
    .sort()
    .at(-1) ?? null;

/** Preserve source/report/site denominators; never infer organic from all traffic. */
export function summarizeImportedMatomo(
  rows: Row[],
  period: AnalyticsPeriod,
): AnalyticsSummary {
  const result = unavailableMatomoSummary(
    "MATOMO_ALL_TRAFFIC_NOT_ORGANIC",
    "unconfigured",
  );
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

type AccessIssue = {
  code: string;
  state: Extract<
    AnalyticsSummaryState,
    "unconfigured" | "auth_error" | "permission_denied"
  >;
};
type MatomoAccess = { connectorVersion?: number; issue?: AccessIssue };

export async function importedMatomoAccess(
  tx: DbTx,
  scope: Scope,
  binding?: AnalyticsBinding,
): Promise<MatomoAccess> {
  const issue = (code: string, state: AccessIssue["state"]) => ({
    issue: { code, state },
  });
  // A fresh membership lookup must not widen a deliberately narrowed caller scope.
  try {
    authorize(moduleScope(scope, "marketing"), PROJECT_READ);
  } catch {
    return issue("MATOMO_PERMISSION_DENIED", "permission_denied");
  }
  const current = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!current) return issue("MATOMO_PERMISSION_DENIED", "permission_denied");
  try {
    await assertModuleEnabled(tx, current, "marketing");
    authorize(moduleScope(current, "marketing"), PROJECT_READ);
  } catch (error) {
    if (
      error instanceof DomainError &&
      ["MODULE_DISABLED", "MODULE_NOT_AVAILABLE", "FORBIDDEN"].includes(
        error.code,
      )
    )
      return issue("MATOMO_MODULE_UNAVAILABLE", "permission_denied");
    throw error;
  }
  if (!binding) return {};
  const connector = await tx.entity.findFirst({
    where: {
      workspaceId: current.workspaceId,
      projectId: current.projectId,
      kind: "connectors",
      id: binding.connectionId,
    },
  });
  const config = data(connector);
  if (config.provider !== "matomo" || Number(config.siteId) !== binding.siteId)
    return issue("MATOMO_CONNECTION_OR_SITE_NOT_MAPPED", "unconfigured");
  if (!connectionVerified(config.status))
    return config.status === "configured"
      ? issue("MATOMO_CONNECTION_NOT_VERIFIED", "unconfigured")
      : issue("MATOMO_PERMISSION_DENIED", "permission_denied");
  try {
    await connectionAccess(tx, current, config);
  } catch (error) {
    return error instanceof DomainError &&
      error.code === "CONNECTION_NOT_GRANTED"
      ? issue("MATOMO_PERMISSION_DENIED", "permission_denied")
      : issue("MATOMO_AUTHENTICATION_FAILED", "auth_error");
  }
  return { connectorVersion: connector!.version };
}

export async function canReadImportedMatomoSummary(
  tx: DbTx,
  scope: Scope,
  binding?: AnalyticsBinding,
) {
  return !(await importedMatomoAccess(tx, scope, binding)).issue;
}

const organicReceiptScope = (scope: Scope, binding: AnalyticsBinding) => ({
  workspaceId: scope.workspaceId,
  projectId: scope.projectId,
  resourceId: binding.connectionId,
});
const organicReceiptFilters = (
  binding: AnalyticsBinding,
): Prisma.AuditEventWhereInput[] => [
  { metadata: { path: ["siteId"], equals: binding.siteId } },
  { metadata: { path: ["segment"], equals: "organic_search" } },
];

export async function latestOrganicMatomoReceiptError(
  tx: DbTx,
  scope: Scope,
  binding: AnalyticsBinding,
  connectorVersion: number,
) {
  const receipt = await tx.auditEvent.findFirst({
    where: {
      ...organicReceiptScope(scope, binding),
      action: { in: ["matomo.report_imported", "matomo.report_failed"] },
      AND: [
        ...organicReceiptFilters(binding),
        { metadata: { path: ["method"], equals: "VisitsSummary.get" } },
        { metadata: { path: ["connectorVersion"], equals: connectorVersion } },
      ],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { action: true, metadata: true },
  });
  return receipt?.action === "matomo.report_failed"
    ? (receipt.metadata as { code?: string }).code
    : undefined;
}

export async function readImportedMatomoSummary(
  tx: DbTx,
  scope: Scope,
  period: AnalyticsPeriod,
  binding?: AnalyticsBinding,
  filters?: { page?: string; timezone?: string; currency?: string },
): Promise<AnalyticsSummary> {
  const access = await importedMatomoAccess(tx, scope, binding);
  if (access.issue)
    return unavailableMatomoSummary(access.issue.code, access.issue.state);

  // A separate limit for URL/referrer detail prevents a large table crowding
  // out aggregate daily rows for the same site and date range.
  const where = {
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
    kind: "metrics",
  };
  const common: Prisma.EntityWhereInput[] = [
    { data: { path: ["source"], equals: "matomo" } },
    { data: { path: ["synthetic"], equals: false } },
    ...(binding
      ? [
          { data: { path: ["connectorId"], equals: binding.connectionId } },
          { data: { path: ["siteId"], equals: binding.siteId } },
          { data: { path: ["segment"], equals: "organic_search" } },
        ]
      : []),
    ...(filters?.timezone
      ? [{ data: { path: ["timezone"], equals: filters.timezone } }]
      : []),
    ...(filters?.currency
      ? [{ data: { path: ["currency"], equals: filters.currency } }]
      : []),
    { data: { path: ["date"], gte: period.startDate } },
    { data: { path: ["date"], lte: period.endDate } },
  ];
  const readRows = (
    methods: string[],
    limit: number,
    detail = false,
    page?: string,
  ) =>
    tx.entity.findMany({
      where: {
        ...where,
        AND: [
          ...common,
          ...(page ? [{ data: { path: ["campaign"], equals: page } }] : []),
          ...(detail
            ? [
                {
                  OR: [
                    {
                      data: {
                        path: ["missingFromLatest"],
                        equals: Prisma.AnyNull,
                      },
                    },
                    { data: { path: ["missingFromLatest"], equals: false } },
                  ],
                },
              ]
            : []),
          {
            OR: methods.map((method) => ({
              data: { path: ["reportMethod"], equals: method },
              ...(binding && method === "Goals.get"
                ? {
                    AND: [
                      {
                        data: {
                          path: ["accountId"],
                          string_ends_with: ":goal:all:segment:organic_search",
                        },
                      },
                    ],
                  }
                : {}),
            })),
          },
        ],
      },
      orderBy: { id: "asc" },
      take: limit + 1,
      select: { id: true, version: true, data: true, updatedAt: true },
    });

  const totals = await readRows(
    supported,
    binding ? TOTAL_LIMIT : DETAIL_LIMIT,
  );
  if (!binding) {
    const fallback = summarizeImportedMatomo(
      totals.slice(0, DETAIL_LIMIT),
      period,
    );
    if (totals.length > DETAIL_LIMIT) {
      fallback.warnings.push("MATOMO_ROW_LIMIT");
      fallback.groups = fallback.groups.map((group) => ({
        ...group,
        complete: false,
      }));
      fallback.metrics.sessions =
        fallback.metrics.pageViews =
        fallback.metrics.conversions =
          null;
    }
    const after = await importedMatomoAccess(tx, scope);
    return after.issue
      ? unavailableMatomoSummary(after.issue.code, after.issue.state)
      : fallback;
  }

  const [pages, engines, lastImport, lastError] = await Promise.all([
    readRows(["Actions.getEntryPageUrls"], DETAIL_LIMIT, true, filters?.page),
    readRows(["Referrers.getSearchEngines"], DETAIL_LIMIT, true),
    tx.auditEvent.findFirst({
      where: {
        ...organicReceiptScope(scope, binding),
        action: "matomo.report_imported",
        AND: [
          ...organicReceiptFilters(binding),
          ...(filters?.timezone
            ? [{ metadata: { path: ["timezone"], equals: filters.timezone } }]
            : []),
          ...(filters?.currency
            ? [{ metadata: { path: ["currency"], equals: filters.currency } }]
            : []),
          { metadata: { path: ["date"], gte: period.startDate } },
          { metadata: { path: ["date"], lte: period.endDate } },
        ],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { createdAt: true },
    }),
    latestOrganicMatomoReceiptError(
      tx,
      scope,
      binding,
      access.connectorVersion!,
    ),
  ]);
  const after = await importedMatomoAccess(tx, scope, binding);
  if (after.issue)
    return unavailableMatomoSummary(after.issue.code, after.issue.state);
  if (access.connectorVersion !== after.connectorVersion)
    return unavailableMatomoSummary(
      "MATOMO_CONNECTION_CHANGED",
      "permission_denied",
    );
  if (lastError === "MATOMO_AUTHENTICATION_FAILED")
    return unavailableMatomoSummary(lastError, "auth_error");
  if (lastError === "MATOMO_PERMISSION_DENIED")
    return unavailableMatomoSummary(lastError, "permission_denied");
  const result = summarizeOrganicMatomo(
    [
      ...totals.slice(0, TOTAL_LIMIT),
      ...pages.slice(0, DETAIL_LIMIT),
      ...engines.slice(0, DETAIL_LIMIT),
    ],
    period,
  );
  if (lastImport) {
    const timestamp = lastImport.createdAt.toISOString();
    if (!result.lastSyncedAt || timestamp > result.lastSyncedAt)
      result.lastSyncedAt = timestamp;
  }
  if (lastError) result.warnings.push(lastError);
  if (totals.length > TOTAL_LIMIT) {
    result.warnings.push("MATOMO_ROW_LIMIT");
    result.state = "partial";
    for (const key of Object.keys(
      result.metrics,
    ) as (keyof AnalyticsSummary["metrics"])[])
      result.metrics[key] = null;
    result.groups = result.groups.map((group) => ({
      ...group,
      complete: false,
    }));
  }
  if (pages.length > DETAIL_LIMIT) {
    result.warnings.push("MATOMO_LANDING_PAGE_ROW_LIMIT");
    result.landingPages = [];
  }
  if (engines.length > DETAIL_LIMIT) {
    result.warnings.push("MATOMO_SEARCH_ENGINE_ROW_LIMIT");
    result.searchEngines = [];
  }
  if (!result.available && result.state === "not_imported") {
    const schedule = await tx.entity.findFirst({
      where: { ...where, kind: "matomo_schedules" },
      select: { data: true },
    });
    const settings = data(schedule);
    if (
      settings.connectorId !== binding.connectionId ||
      settings.siteId !== binding.siteId
    )
      result.warnings.push("MATOMO_ORGANIC_SCHEDULE_NOT_CONFIGURED_FOR_SITE");
    else if (settings.enabled !== true || settings.organicSearch !== true)
      result.warnings.push("MATOMO_ORGANIC_SCHEDULE_DISABLED");
  }
  const now = Date.now();
  if (
    result.available &&
    result.lastSyncedAt &&
    period.endDate >= day(now - 3 * DAY_MS) &&
    now - Date.parse(result.lastSyncedAt) > STALE_MS
  ) {
    result.state = "stale";
    result.warnings.push("MATOMO_DATA_STALE");
  }
  return result;
}

export function summarizeOrganicMatomo(
  rows: Row[],
  period: AnalyticsPeriod,
): AnalyticsSummary {
  const result = unavailableMatomoSummary(
    "MATOMO_SEARCH_REFERRER_SEGMENT",
    "not_imported",
  );
  const dates = daysOf(period);
  const days = dates.length;
  const organic = rows
    .map((row) => data(row))
    .filter(
      (row) =>
        row.source === "matomo" &&
        row.synthetic === false &&
        row.segment === "organic_search" &&
        row.date >= period.startDate &&
        row.date <= period.endDate &&
        row.missingFromLatest !== true,
    );
  const sites = new Set(
    organic.map((row) =>
      JSON.stringify([row.connectorId, row.siteId, row.timezone, row.currency]),
    ),
  );
  const from = (method: string) =>
    organic.filter(
      (row) =>
        row.reportMethod === method &&
        (method !== "Goals.get" ||
          (row.goalId == null &&
            !/:goal:\d+(?::|$)/.test(String(row.accountId)))),
    );
  const coverage = (items: ReturnType<typeof from>) =>
    sites.size === 1 &&
    items.length === days &&
    new Set(items.map((row) => row.date)).size === days;
  const count = (value: unknown): value is number =>
    Number.isSafeInteger(value) && Number(value) >= 0;
  const total = (items: ReturnType<typeof from>, name: string) =>
    coverage(items) && items.every((row) => count(row[name]))
      ? items.reduce((sum, row) => sum + Number(row[name]), 0)
      : null;
  const visits = from("VisitsSummary.get");
  const actions = from("Actions.get");
  const goals = from("Goals.get");
  const observed = new Set(
    visits.filter((item) => count(item.sessions)).map((item) => item.date),
  );
  result.coverage = {
    expectedDays: days,
    importedDays: observed.size,
    missingDays: dates.filter((date) => !observed.has(date)),
  };
  const sessions = total(visits, "sessions");
  const bounces = total(visits, "bounceCount");
  const duration = total(visits, "visitDurationSeconds");
  const goalsAbsent =
    coverage(goals) && goals.every((row) => row.goalsConfigured === false);
  const converted = goalsAbsent
    ? null
    : (total(goals, "convertedSessions") ?? total(visits, "convertedSessions"));
  result.available = organic.length > 0;
  result.metrics.organicVisits = result.metrics.sessions = sessions;
  result.metrics.organicVisitors =
    days === 1 ? total(visits, "uniqueVisitors") : null;
  result.metrics.bounceRate =
    sessions && bounces !== null && bounces <= sessions
      ? bounces / sessions
      : null;
  result.metrics.averageVisitDuration =
    sessions && duration !== null ? duration / sessions : null;
  result.metrics.pageViews = total(actions, "pageviews");
  result.metrics.conversions = total(goals, "conversions");
  const complete = (report: string) => {
    if (report === "VisitsSummary.get") return sessions !== null;
    if (report === "Actions.get") return result.metrics.pageViews !== null;
    return result.metrics.conversions !== null || goalsAbsent;
  };
  result.state = !result.available
    ? "not_imported"
    : sessions === 0
      ? "no_traffic"
      : supported.every(complete)
        ? "complete"
        : "partial";
  result.metrics.organicConversionRate =
    sessions && converted !== null && converted <= sessions
      ? converted / sessions
      : null;
  result.dataThrough = [...observed].sort().at(-1) ?? null;
  result.lastSyncedAt = newest(organic, "providerFetchedAt");
  result.groups = supported.flatMap((report) => {
    const items = from(report);
    return items.length
      ? [
          {
            siteId:
              typeof items[0]!.siteId === "number" ? items[0]!.siteId : null,
            report,
            timezone:
              sites.size === 1 && typeof items[0]!.timezone === "string"
                ? items[0]!.timezone.slice(0, 80)
                : null,
            sessions: total(items, "sessions"),
            pageViews: total(items, "pageviews"),
            conversions: total(items, "conversions"),
            days: new Set(items.map((item) => item.date)).size,
            complete: complete(report),
            lastSyncedAt: newest(items, "providerFetchedAt"),
          },
        ]
      : [];
  });
  const top = (counts: Map<string, number>) =>
    [...counts]
      .sort(
        (left, right) => right[1] - left[1] || left[0].localeCompare(right[0]),
      )
      .slice(0, 10);
  const pages = new Map<string, number>();
  const engines = new Map<string, number>();
  if (sites.size === 1) {
    for (const item of from("Actions.getEntryPageUrls")) {
      const url = URL.parse(String(item.campaign));
      if (
        !url ||
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        !count(item.entryVisits)
      )
        continue;
      url.search = "";
      url.hash = "";
      pages.set(url.href, (pages.get(url.href) ?? 0) + item.entryVisits);
    }
    for (const item of from("Referrers.getSearchEngines")) {
      if (
        typeof item.campaign !== "string" ||
        !/^[\p{L}\p{N} .()'_+&-]{1,80}$/u.test(item.campaign) ||
        !count(item.sessions)
      )
        continue;
      engines.set(
        item.campaign,
        (engines.get(item.campaign) ?? 0) + item.sessions,
      );
    }
  }
  result.landingPages = top(pages).map(([page, sessions]) => ({
    page,
    sessions,
  }));
  result.searchEngines = top(engines).map(([name, sessions]) => ({
    name,
    sessions,
  }));
  result.warnings.push(
    "MATOMO_SITE_DATES_TRACKING_AND_CONSENT_DIFFER_FROM_GOOGLE",
    "MATOMO_LANDING_PAGE_COUNTS_FROM_RETURNED_IMPORT_ROWS",
    "MATOMO_SEARCH_ENGINE_COUNTS_FROM_RETURNED_IMPORT_ROWS",
  );
  if (days !== 1)
    result.warnings.push(
      "MATOMO_DAILY_UNIQUE_VISITORS_CANNOT_BE_ADDED_ACROSS_DAYS",
    );
  if (sessions === null)
    result.warnings.push("MATOMO_ORGANIC_IMPORT_PARTIAL_OR_MISSING");
  if (!result.available)
    result.warnings.push("MATOMO_ORGANIC_IMPORT_NOT_RUN_FOR_PERIOD");
  else if (sites.size !== 1)
    result.warnings.push("MATOMO_MULTIPLE_SITES_OR_TIMEZONES");
  if (result.state === "partial")
    result.warnings.push("MATOMO_ORGANIC_STREAMS_PARTIAL");
  if (goalsAbsent) result.warnings.push("MATOMO_NO_CONFIGURED_GOALS");
  return result;
}
