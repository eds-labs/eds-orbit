import { Prisma } from "../../../../../../packages/db/src/index.ts";
import { importedRowSchema } from "../../../../../../packages/analytics-store/src/import-contract.ts";
import type {
  AnalyticsHistorySource,
  HistorySourceBinding,
} from "../../../platform/analytics/history-source.ts";
import { data, DomainError } from "../../../shared.ts";
import { importedMatomoAccess } from "./seo-summary.ts";
import { matomoOrganicAnalytics } from "./seo-organic-outcomes.ts";
import { savedMarketingMatomoPage } from "./saved-history.ts";
const reports = {
  "VisitsSummary.get": "daily",
  "Actions.get": "daily",
  "Actions.getPageUrls": "page",
  "Actions.getEntryPageUrls": "page",
  "Referrers.getSearchEngines": "source",
  "Referrers.getCampaigns": "campaign",
  "Goals.get": "conversion",
} as const;
const numeric = (binding: HistorySourceBinding) => ({
  connectionId: binding.connectionId,
  siteId: Number(binding.siteId),
});
const where = (
  scope: { workspaceId: string; projectId: string },
  binding: HistorySourceBinding,
): {
  workspaceId: string;
  projectId: string;
  kind: string;
  AND: Prisma.EntityWhereInput[];
} =>
  ({
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
    kind: "metrics",
    AND: [
      { data: { path: ["source"], equals: "matomo" } },
      { data: { path: ["synthetic"], equals: false } },
      { data: { path: ["connectorId"], equals: binding.connectionId } },
      { data: { path: ["siteId"], equals: Number(binding.siteId) } },
    ],
  }) satisfies Prisma.EntityWhereInput;
function safeLabel(raw: unknown) {
  if (typeof raw !== "string")
    throw new DomainError("ANALYTICS_IMPORT_SOURCE_RECORD_INVALID", 409);
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      u.username = "";
      u.password = "";
      u.search = "";
      u.hash = "";
      return u.href;
    } catch {
      throw new DomainError("ANALYTICS_IMPORT_SOURCE_RECORD_INVALID", 409);
    }
  }
  return raw;
}
export function historicalMatomoRow(entity: {
  id: string;
  version: number;
  data: unknown;
  updatedAt: Date;
}) {
  const d = data(entity);
  const report = reports[d.reportMethod as keyof typeof reports];
  if (!report) return null;
  const count = (key: string) =>
    typeof d[key] === "number" && Number.isSafeInteger(d[key]) && d[key] >= 0
      ? d[key]
      : null;
  const goal =
    Number.isSafeInteger(d.goalId) && d.goalId > 0
      ? String(d.goalId)
      : typeof d.campaign === "string" && /^goal:[1-9]\d*$/.test(d.campaign)
        ? d.campaign.slice(5)
        : undefined;
  const row = importedRowSchema.safeParse({
    report,
    reportMethod: d.reportMethod,
    date: d.date,
    rowKey: d.externalId,
    label: safeLabel(d.campaign),
    segment: d.segment === "organic_search" ? "organic_search" : "all",
    ...(goal ? { externalGoalId: goal } : {}),
    ...(typeof d.currency === "string" ? { currency: d.currency } : {}),
    metrics: {
      pageviews: count("pageviews"),
      sessions: count("sessions"),
      visitors: count("uniqueVisitors"),
      events: null,
      conversions: count("conversions"),
      convertedSessions: count("convertedSessions"),
      revenueMicros:
        typeof d.revenueMicros === "number" &&
        Number.isSafeInteger(d.revenueMicros)
          ? d.revenueMicros
          : null,
    },
    sourceUpdatedAt: d.providerFetchedAt,
    sourceReceivedAt: entity.updatedAt.toISOString(),
    complete: d.complete === true,
    deleted: d.missingFromLatest === true,
    limitations: [
      "IMPORTED_AGGREGATE_NOT_RAW_EVENT",
      "CURRENCY_OPERATOR_SUPPLIED",
      ...(d.complete === true ? [] : ["PROVIDER_COVERAGE_UNCONFIRMED"]),
      ...(d.goalsConfigured === false ? ["SOURCE_GOALS_NOT_CONFIGURED"] : []),
    ],
    correctionVersion: entity.version,
  });
  if (!row.success)
    throw new DomainError("ANALYTICS_IMPORT_SOURCE_RECORD_INVALID", 409);
  return row.data;
}
export const matomoHistorySource: AnalyticsHistorySource = {
  savedPage: savedMarketingMatomoPage,
  async list(tx, scope) {
    const rows = await tx.entity.findMany({
      where: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        kind: "connectors",
        data: { path: ["provider"], equals: "matomo" },
      },
      take: 100,
      orderBy: { id: "asc" },
    });
    const result = [];
    for (const row of rows) {
      const d = data(row);
      try {
        result.push(
          await matomoHistorySource.describe(tx, scope, {
            connectionId: row.id,
            siteId: String(d.siteId),
          }),
        );
      } catch (e) {
        if (!(e instanceof DomainError) || ![403, 404, 409].includes(e.status))
          throw e;
      }
    }
    return result;
  },
  async describe(tx, scope, binding) {
    if (!/^[1-9]\d{0,9}$/.test(binding.siteId))
      throw new DomainError("ANALYTICS_IMPORT_SOURCE_UNAVAILABLE", 403);
    const access = await importedMatomoAccess(tx, scope, numeric(binding));
    if (access.issue || !access.connectorVersion)
      throw new DomainError("ANALYTICS_IMPORT_SOURCE_UNAVAILABLE", 403);
    const connector = await tx.entity.findFirst({
      where: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        kind: "connectors",
        id: binding.connectionId,
      },
      select: { data: true },
    });
    const zones = await tx.$queryRaw<
      Array<{ timezone: string }>
    >`SELECT DISTINCT data->>'timezone' timezone FROM "Entity" WHERE "workspaceId"=${scope.workspaceId}::uuid AND "projectId"=${scope.projectId}::uuid AND kind='metrics' AND data->>'source'='matomo' AND data->>'synthetic'='false' AND data->>'connectorId'=${binding.connectionId} AND data->>'siteId'=${binding.siteId} AND data->>'timezone' IS NOT NULL LIMIT 20`;
    const catalog = await matomoOrganicAnalytics.describe(tx, scope, binding);
    const goalRows = await tx.entity.findMany({
      where: {
        ...where(scope, binding),
        AND: [
          ...where(scope, binding).AND,
          { data: { path: ["reportMethod"], equals: "Goals.get" } },
        ],
      },
      select: { data: true },
      take: 500,
    });
    const goals = new Map(catalog.goals.map((g) => [g.externalGoalId, g]));
    for (const row of goalRows) {
      const d = data(row);
      const id =
        Number.isSafeInteger(d.goalId) && d.goalId > 0
          ? String(d.goalId)
          : typeof d.campaign === "string" && /^goal:[1-9]\d*$/.test(d.campaign)
            ? d.campaign.slice(5)
            : null;
      if (id && !goals.has(id))
        goals.set(id, { externalGoalId: id, label: `Goal ${id}` });
    }

    return {
      binding,
      label: String(data(connector).name ?? "Matomo")
        .replace(/\p{C}/gu, "")
        .slice(0, 120),
      version: access.connectorVersion,
      timezones: [
        ...new Set([
          ...zones.map((x) => x.timezone),
          ...(catalog.timezone ? [catalog.timezone] : []),
        ]),
      ].sort(),
      goals: [...goals.values()]
        .sort((a, b) => a.externalGoalId.localeCompare(b.externalGoalId))
        .slice(0, 100),
      warnings: [
        "STORED_MATOMO_FACTS_ONLY",
        "USE_EXISTING_MATOMO_BACKFILL_FOR_MISSING_DAYS",
      ],
    };
  },
  async page(tx, scope, binding, request) {
    const before = await matomoHistorySource.describe(tx, scope, binding);
    const base = where(scope, binding);
    base.AND.push(
      { data: { path: ["date"], gte: request.startDate } },
      { data: { path: ["date"], lte: request.endDate } },
      { data: { path: ["timezone"], equals: request.timezone } },
    );
    const filter = {
      ...base,
      AND: [
        ...base.AND,
        {
          OR: Object.entries(reports)
            .filter(
              ([, report]) =>
                !request.reports || request.reports.includes(report),
            )
            .map(([reportMethod]) => ({
              data: { path: ["reportMethod"], equals: reportMethod },
            })),
        },
      ],
    };
    const limit = Math.min(200, Math.max(1, request.limit));
    const rows = await tx.entity.findMany({
      where: {
        ...filter,
        ...(request.afterId ? { id: { gt: request.afterId } } : {}),
      },
      orderBy: { id: "asc" },
      take: limit + 1,
    });
    const totalRows = await tx.entity.count({ where: filter });
    const daily = await tx.entity.findMany({
      where: {
        ...filter,
        AND: [
          ...filter.AND,
          { data: { path: ["reportMethod"], equals: "VisitsSummary.get" } },
        ],
      },
      select: { data: true },
      take: 1000,
    });
    const observed = new Set(
      daily
        .filter((r) => data(r).segment !== "organic_search")
        .map((r) => data(r).date),
    );
    const missingDays = [];
    for (
      let d = Date.parse(request.startDate);
      d <= Date.parse(request.endDate);
      d += 86400000
    ) {
      const date = new Date(d).toISOString().slice(0, 10);
      if (!observed.has(date)) missingDays.push(date);
    }
    const page = rows.slice(0, limit);
    const records = page.flatMap((row) => {
      const normalized = historicalMatomoRow(row);
      return normalized ? [{ id: row.id, row: normalized }] : [];
    });
    const after = await importedMatomoAccess(tx, scope, numeric(binding));
    if (after.issue || after.connectorVersion !== before.version)
      throw new DomainError("ANALYTICS_IMPORT_SOURCE_CHANGED", 409);
    return {
      records,
      afterId: page.at(-1)?.id ?? request.afterId ?? null,
      hasMore: rows.length > limit,
      totalRows,
      missingDays,
    };
  },
};
