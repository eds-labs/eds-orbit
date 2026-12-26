import { Prisma, type DbTx } from "../../../../../../packages/db/src/index.ts";
import type {
  SavedMatomoMetric,
  SavedMatomoRow,
} from "../../../../../../packages/module-contracts/src/analytics-provider-comparison.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import type {
  HistorySourceBinding,
  SavedHistorySourcePage,
  SavedHistorySourceRequest,
} from "../../../platform/analytics/history-source.ts";
import { data, DomainError } from "../../../shared.ts";
import { importedMatomoAccess } from "./seo-summary.ts";

const metricKeys = {
  pageviews: "pageviews",
  sessions: "sessions",
  visitors: "uniqueVisitors",
  events: "events",
  conversions: "conversions",
  convertedSessions: "convertedSessions",
  revenueMicros: "revenueMicros",
  bounceCount: "bounceCount",
  visitDurationSeconds: "visitDurationSeconds",
  entryVisits: "entryVisits",
  impressions: "impressions",
  clicks: "clicks",
  outlinkClicks: "outlinkClicks",
} satisfies Record<SavedMatomoMetric, string>;
const iso = (value: unknown) =>
  typeof value === "string" && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : null;
const safeText = (value: unknown, length: number) =>
  typeof value === "string"
    ? value.replace(/\p{C}/gu, "").slice(0, length)
    : "";
function label(value: unknown) {
  const clean = safeText(value, 2048);
  if (!/^https?:\/\//i.test(clean)) return clean.split(/[?#]/, 1)[0]!;
  try {
    const url = new URL(clean);
    return url.origin + url.pathname;
  } catch {
    return "";
  }
}
function normalize(row: {
  id: string;
  version: number;
  data: unknown;
  updatedAt: Date;
}): SavedMatomoRow {
  const value = data(row);
  const metrics: SavedMatomoRow["metrics"] = {};
  for (const [key, field] of Object.entries(metricKeys) as [
    SavedMatomoMetric,
    string,
  ][]) {
    const candidate = value[field];
    if (candidate === undefined) continue;
    metrics[key] =
      typeof candidate === "number" &&
      Number.isSafeInteger(candidate) &&
      (key === "revenueMicros" || candidate >= 0)
        ? candidate
        : null;
  }
  const goalMatch = /^goal:([1-9]\d*)$/.exec(value.campaign);
  const externalGoalId =
    Number.isSafeInteger(value.goalId) && value.goalId > 0
      ? String(value.goalId)
      : goalMatch?.[1];
  return {
    id: row.id,
    date: value.date,
    reportMethod: safeText(value.reportMethod, 100),
    label: label(value.campaign),
    metrics,
    complete: value.complete === true,
    ...(externalGoalId && { externalGoalId }),
    ...(typeof value.currency === "string" &&
      /^[A-Z]{3}$/.test(value.currency) && { currency: value.currency }),
    sourceUpdatedAt: iso(value.providerFetchedAt),
    sourceReceivedAt: row.updatedAt.toISOString(),
    correctionVersion: row.version,
    deleted: value.missingFromLatest === true,
    limitations: Array.isArray(value.limitations)
      ? value.limitations
          .slice(0, 20)
          .map((text: unknown) => safeText(text, 250))
          .filter(Boolean)
      : [],
  };
}

export async function savedMarketingMatomoPage(
  tx: DbTx,
  scope: Scope,
  binding: HistorySourceBinding,
  request: SavedHistorySourceRequest,
): Promise<SavedHistorySourcePage> {
  const accessBinding = {
    connectionId: binding.connectionId,
    siteId: Number(binding.siteId),
  };
  const before = await importedMatomoAccess(tx, scope, accessBinding);
  if (before.issue || !before.connectorVersion)
    throw new DomainError("ANALYTICS_IMPORT_SOURCE_UNAVAILABLE", 403);

  const segment = request.segment === "all" ? "all" : "organic_search";
  const method = request.reportMethod
    ? Prisma.sql`AND data->>'reportMethod' = ${request.reportMethod}`
    : Prisma.empty;
  const filter = Prisma.sql`
    "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid AND "kind" = 'metrics'
    AND data->>'source' = 'matomo' AND data->'synthetic' = 'false'::jsonb
    AND data->>'connectorId' = ${binding.connectionId} AND data->>'siteId' = ${binding.siteId}
    AND data->>'timezone' = ${request.timezone} AND COALESCE(data->>'segment', 'all') = ${segment}
    AND data->>'date' BETWEEN ${request.startDate} AND ${request.endDate}
    ${method}`;
  const records = await tx.$queryRaw<
    Array<{ id: string; version: number; data: unknown; updatedAt: Date }>
  >`
    SELECT id, version, data, "updatedAt" FROM "Entity" WHERE ${filter}
    ORDER BY data->>'date', data->>'reportMethod', id
    LIMIT ${request.limit} OFFSET ${request.offset}`;
  const [summary] = await tx.$queryRaw<
    Array<{
      n: bigint;
      incomplete: bigint;
      through: string | null;
      days: Array<string | null>;
    }>
  >`
    SELECT count(*) n, count(*) FILTER(WHERE data->>'complete' IS DISTINCT FROM 'true') AS incomplete,
      max(data->>'providerFetchedAt') AS through,
      COALESCE(array_agg(DISTINCT data->>'date') FILTER (
        WHERE data->>'missingFromLatest' IS DISTINCT FROM 'true'
        AND CASE COALESCE(${request.reportMethod ?? null}::text, 'VisitsSummary.get')
          WHEN 'VisitsSummary.get' THEN data->>'reportMethod' = 'VisitsSummary.get' AND jsonb_typeof(data->'sessions') = 'number'
          WHEN 'Actions.get' THEN jsonb_typeof(data->'pageviews') = 'number'
          WHEN 'Goals.get' THEN jsonb_typeof(data->'conversions') = 'number'
          ELSE TRUE END
      ), ARRAY[]::text[]) AS days
    FROM "Entity" WHERE ${filter}`;
  const receiptMethod = request.reportMethod
    ? Prisma.sql`AND metadata->>'method' = ${request.reportMethod}`
    : Prisma.empty;
  const receipts = await tx.$queryRaw<
    Array<{ date: string; method: string; checkedAt: Date }>
  >`
    SELECT metadata->>'date' AS date, metadata->>'method' AS method, max("createdAt") AS "checkedAt"
    FROM "AuditEvent" WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
    AND "action" = 'matomo.report_imported' AND "resourceId" = ${binding.connectionId}
    AND metadata->>'siteId' = ${binding.siteId} AND metadata->>'timezone' = ${request.timezone}
    AND COALESCE(metadata->>'segment', 'all') = ${segment}
    AND metadata->>'date' BETWEEN ${request.startDate} AND ${request.endDate}
    ${receiptMethod} GROUP BY 1, 2 ORDER BY "checkedAt" DESC`;

  const after = await importedMatomoAccess(tx, scope, accessBinding);
  if (after.issue || after.connectorVersion !== before.connectorVersion)
    throw new DomainError("ANALYTICS_IMPORT_SOURCE_CHANGED", 409);
  const dates = new Set(summary?.days ?? []);
  if (
    request.reportMethod &&
    !["VisitsSummary.get", "Actions.get", "Goals.get"].includes(
      request.reportMethod,
    )
  ) {
    for (const receipt of receipts) dates.add(receipt.date);
  }
  const missingDays = [];
  for (
    let at = Date.parse(request.startDate);
    at <= Date.parse(request.endDate);
    at += 86_400_000
  ) {
    const date = new Date(at).toISOString().slice(0, 10);
    if (!dates.has(date)) missingDays.push(date);
  }
  return {
    rows: records.map(normalize),
    totalRows: Number(summary?.n ?? 0),
    dataThrough: iso(summary?.through),
    lastCheckedAt: receipts[0]?.checkedAt.toISOString() ?? null,
    storedCoverageConfirmed:
      Number(summary?.n ?? 0) > 0 &&
      Number(summary?.incomplete ?? 0) === 0 &&
      !missingDays.length,
    missingDays,
  };
}
