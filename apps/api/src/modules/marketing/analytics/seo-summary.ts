import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import {
  type AnalyticsPeriod,
  type AnalyticsSummary,
  unavailableMatomoSummary,
} from "../../../platform/analytics/summary.ts";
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
    return true;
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
): Promise<AnalyticsSummary> {
  if (!(await canReadImportedMatomoSummary(tx, scope)))
    return unavailableMatomoSummary("MATOMO_MODULE_UNAVAILABLE");
  const rows = await tx.entity.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      kind: "metrics",
      AND: [
        { data: { path: ["source"], equals: "matomo" } },
        { data: { path: ["synthetic"], equals: false } },
        { data: { path: ["date"], gte: period.startDate } },
        { data: { path: ["date"], lte: period.endDate } },
        {
          OR: supported.map((method) => ({
            data: { path: ["reportMethod"], equals: method },
          })),
        },
      ],
    },
    orderBy: { id: "asc" },
    take: 1001,
    select: { id: true, version: true, data: true, updatedAt: true },
  });
  const result = summarizeImportedMatomo(rows.slice(0, 1000), period);
  if (rows.length > 1000) {
    result.warnings.push("MATOMO_ROW_LIMIT");
    result.groups = result.groups.map((group) => ({
      ...group,
      complete: false,
    }));
    result.metrics.sessions =
      result.metrics.pageViews =
      result.metrics.conversions =
        null;
  }
  if (!(await canReadImportedMatomoSummary(tx, scope)))
    return unavailableMatomoSummary("MATOMO_MODULE_UNAVAILABLE");
  return result;
}
