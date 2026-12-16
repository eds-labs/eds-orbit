import { scoped } from "../../../../../../packages/db/src/index.ts";
import type {
  WebsiteAnalyticsProvider,
  WebsiteAnalyticsRequest,
  WebsiteAnalyticsResult,
} from "../../../platform/analytics/providers.ts";
import { data, DomainError } from "../../../shared.ts";
import { importedMatomoAccess } from "./seo-summary.ts";

type Fact = Record<string, any>;
const measured = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const sum = (rows: Fact[], field: string): number | null => {
  if (!rows.length || !rows.every((r) => measured(r[field]))) return null;
  const value = rows.reduce((n, r) => n + r[field], 0);
  return Number.isSafeInteger(value) ? value : null;
};

/** Imported reports retain provider denominators; no external request or fabricated raw event. */
export function summarizeWebsiteMatomo(
  rows: Fact[],
  request: WebsiteAnalyticsRequest,
) {
  const expectedDays =
    Math.floor(
      (Date.parse(request.endDate) - Date.parse(request.startDate)) / 86400000,
    ) + 1;
  const days = Array.from({ length: expectedDays }, (_, i) =>
    new Date(Date.parse(request.startDate) + i * 86400000)
      .toISOString()
      .slice(0, 10),
  );
  const method = request.page
    ? "Actions.getPageUrls"
    : request.campaign || request.dimension === "campaign"
      ? "Referrers.getCampaigns"
      : request.dimension === "entry"
        ? "Actions.getEntryPageUrls"
        : request.dimension === "page"
          ? "Actions.getPageUrls"
          : "VisitsSummary.get";
  const selected = rows.filter(
    (r) =>
      r.reportMethod === method &&
      (!request.page || r.campaign === request.page) &&
      (!request.campaign || r.campaign === request.campaign),
  );
  const observed = new Set(selected.map((r) => r.date));
  const missingDays = days.filter((d) => !observed.has(d));
  const timezones = [...new Set(selected.map((r) => r.timezone))];
  const ambiguous =
    timezones.length > 1 ||
    new Set(selected.map((r) => [r.date, r.campaign].join("\u0000"))).size !==
      selected.length;
  const unsupported = !!request.page && !!request.campaign;
  const usable = ambiguous || unsupported ? [] : selected;
  const disjoint =
    method === "VisitsSummary.get" || !!request.page || !!request.campaign;
  const warnings = [
    "MATOMO_IMPORTED_AGGREGATES",
    ...(unsupported ? ["MATOMO_FILTER_COMBINATION_UNAVAILABLE"] : []),
    "MATOMO_RANGE_UNIQUE_VISITORS_UNAVAILABLE",
    "MATOMO_CURRENCY_OPERATOR_SUPPLIED",
    ...(missingDays.length ? ["MISSING_OBSERVATION_DAYS"] : []),
    ...(ambiguous ? ["MATOMO_INCOMPATIBLE_REPORT_DENOMINATORS"] : []),
  ];
  if (request.dimension === "source" || request.dimension === "event")
    warnings.push("MATOMO_DIMENSION_UNAVAILABLE");
  const groups = new Map<string, Fact[]>();
  for (const row of usable) {
    const key = request.dimension === "date" ? row.date : row.campaign;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return {
    metrics: {
      pageviews: sum(usable, "pageviews"),
      sessions: disjoint ? sum(usable, "sessions") : null,
      visitors:
        expectedDays === 1 &&
        usable.length === 1 &&
        measured(usable[0].uniqueVisitors)
          ? usable[0].uniqueVisitors
          : null,
      conversions:
        disjoint && usable.every((r) => r.goalsConfigured === true)
          ? sum(usable, "conversions")
          : null,
      convertedSessions:
        disjoint && usable.every((r) => r.goalsConfigured === true)
          ? sum(usable, "convertedSessions")
          : null,
      revenue: null,
    },
    rows: ["source", "event"].includes(request.dimension ?? "")
      ? []
      : [...groups].slice(0, 200).map(([key, group]) => ({
          key,
          label: key,
          pageviews: sum(group, "pageviews"),
          sessions:
            new Set(group.map((r) => r.campaign)).size === 1
              ? sum(group, "sessions")
              : null,
          visitors: null,
          events: null,
        })),
    timezone: timezones.length === 1 ? String(timezones[0]) : null,
    dataThrough:
      usable
        .map((r) => r.providerFetchedAt ?? r.fetchedAt ?? r.end)
        .filter((v): v is string => typeof v === "string")
        .sort()
        .at(-1) ?? null,
    quality: {
      status: unsupported
        ? "unavailable"
        : !usable.length
          ? "empty"
          : missingDays.length || usable.some((r) => r.complete !== true)
            ? "partial"
            : "observed",
      reasons: warnings,
      missingDays,
    } as WebsiteAnalyticsResult["quality"],
  };
}
export const matomoWebsiteAnalytics: WebsiteAnalyticsProvider = {
  async canRead(tx, scope, binding) {
    return (
      binding.provider === "matomo" &&
      !(
        await importedMatomoAccess(tx, scope, {
          connectionId: binding.connectionId,
          siteId: Number(binding.siteId),
        })
      ).issue
    );
  },
  async read(scope, binding, request) {
    return scoped(scope.workspaceId, scope.projectId, async (tx) => {
      if (binding.provider !== "matomo")
        throw new DomainError("ANALYTICS_BINDING_INVALID", 400);
      const numeric = {
        connectionId: binding.connectionId,
        siteId: Number(binding.siteId),
      };
      const before = await importedMatomoAccess(tx, scope, numeric);
      if (before.issue) throw new DomainError("MATOMO_PERMISSION_DENIED", 403);
      const rows = await tx.entity.findMany({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          kind: "metrics",
          AND: [
            { data: { path: ["source"], equals: "matomo" } },
            { data: { path: ["synthetic"], equals: false } },
            { data: { path: ["connectorId"], equals: binding.connectionId } },
            { data: { path: ["siteId"], equals: Number(binding.siteId) } },
            { data: { path: ["date"], gte: request.startDate } },
            { data: { path: ["date"], lte: request.endDate } },
          ],
        },
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        take: 1001,
      });
      const facts = rows
        .map(data)
        .filter((r) =>
          request.source === "organic_search"
            ? r.segment === "organic_search"
            : !r.segment,
        );
      const summary = summarizeWebsiteMatomo(facts.slice(0, 1000), request);
      if (rows.length > 1000) {
        summary.quality.status = "partial";
        summary.quality.reasons.push("MATOMO_ROW_LIMIT");
      }
      const after = await importedMatomoAccess(tx, scope, numeric);
      if (after.issue || after.connectorVersion !== before.connectorVersion)
        throw new DomainError("MATOMO_PERMISSION_OR_BINDING_CHANGED", 403);
      return {
        source: "matomo",
        metricDefinition: "matomo-import-v1",
        binding,
        period: {
          startDate: request.startDate,
          endDate: request.endDate,
          timezone: summary.timezone,
        },
        metrics: summary.metrics,
        rows: summary.rows,
        dataThrough: summary.dataThrough,
        quality: summary.quality,
      };
    });
  },
};
