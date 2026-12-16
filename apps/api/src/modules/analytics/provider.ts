import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { conversionConfigSchema } from "../../../../../packages/analytics-store/src/index.ts";
import type {
  WebsiteAnalyticsProvider,
  WebsiteAnalyticsResult,
} from "../../platform/analytics/providers.ts";
import type {
  OrganicAnalyticsContribution,
  OrganicAnalyticsCoverage,
} from "../../platform/analytics/summary.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { DomainError, hash, entity, data } from "../../shared.ts";
import { readAnalyticsConversions } from "./conversion-reports.ts";
import { requireAnalyticsAccess } from "./gate.ts";
import { ANALYTICS_READ } from "./permissions.ts";
import { SITE_KIND } from "./service.ts";
import { siteInput } from "./contract.ts";
import { analyticsReportStore } from "./store.ts";
import { analyticsReportQuery } from "./report-contract.ts";
import {
  analyticsStoreInput,
  analyticsConfigurationQuality,
} from "./reports.ts";

/** Reuse the caller's Core transaction; never nest the project advisory lock. */
async function nativeState(tx: DbTx, scope: Scope, id: string) {
  await requireAnalyticsAccess(tx, scope, ANALYTICS_READ);
  const current = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!current) throw new DomainError("ANALYTICS_ACCESS_REVOKED", 403);
  await requireAnalyticsAccess(tx, current, ANALYTICS_READ);
  const row = await entity(tx, current, SITE_KIND, id),
    state = data(row);
  return {
    id: row.id,
    configVersion: state.configVersion,
    trackingId: state.trackingId,
    ...siteInput.parse(state.config),
    conversionConfig: conversionConfigSchema.parse(
      state.conversionConfig ?? {},
    ),
  };
}
const coverage = (
  startDate: string,
  endDate: string,
  missingDays: string[],
): OrganicAnalyticsCoverage => {
  const expectedDays =
    Math.floor((Date.parse(endDate) - Date.parse(startDate)) / 86400000) + 1;
  return {
    expectedDays,
    importedDays: Math.max(0, expectedDays - missingDays.length),
    missingDays,
  };
};
export const nativeAnalyticsProvider: WebsiteAnalyticsProvider = {
  async canRead(tx, scope, binding) {
    if (binding.provider !== "native") return false;
    try {
      await nativeState(tx, scope, binding.siteId);
      return true;
    } catch {
      return false;
    }
  },
  async read(scope, binding, request) {
    if (binding.provider !== "native")
      throw new DomainError("ANALYTICS_BINDING_INVALID", 400);
    const query = {
      startDate: request.startDate,
      endDate: request.endDate,
      dimension: request.dimension ?? "campaign",
      filterCampaign: request.campaign,
      filterPage: request.page,
      filterSource: request.source,
      limit: 200,
    };
    // The full independent read runs outside a Core transaction via the common live-authority wrapper.
    const report = await readAnalyticsConversions(scope, binding.siteId, query);
    const revenue = report.totals.revenueByCurrency.map((r) => ({
      currency: r.currency,
      revenueMicros: r.amountMinor * 10 ** (6 - r.minorUnitExponent),
    }));
    const reliableRevenue =
      report.totals.conversions !== null &&
      revenue.every((r) => Number.isSafeInteger(r.revenueMicros)) &&
      report.totals.unvaluedConversions === 0 &&
      report.totals.currencyMismatchConversions === 0 &&
      !report.quality.reasons.includes("CONVERSIONS_PENDING");
    return {
      binding,
      source: "orbit-native",
      metricDefinition: report.metricDefinition,
      period: {
        ...report.period,
        startDate: request.startDate,
        endDate: request.endDate,
      },
      dataThrough: report.dataThrough,
      quality: {
        ...report.quality,
        reasons: [
          ...new Set([
            ...report.quality.reasons,
            ...(!reliableRevenue ? ["REVENUE_INCOMPLETE_OR_UNSAFE"] : []),
          ]),
        ],
      },
      metrics: {
        pageviews: report.metrics.pageviews,
        sessions: report.metrics.sessions,
        visitors: report.metrics.visitors,
        conversions: report.totals.conversions,
        convertedSessions:
          report.metrics.sessions === null || report.totals.conversions === null
            ? null
            : report.totals.convertedSessions,
        revenue: reliableRevenue ? revenue : null,
      },
      rows: report.rows,
    } satisfies WebsiteAnalyticsResult;
  },
};

export const nativeOrganicAnalytics: OrganicAnalyticsContribution = {
  async describe(tx, scope, binding) {
    const unavailable = {
      state: "permission_denied" as const,
      timezone: null,
      attribution: null,
      version: null,
      comparisonKey: null,
      goals: [],
      warnings: ["NATIVE_ANALYTICS_UNAVAILABLE"],
    };
    if (binding.provider !== "native") return unavailable;
    try {
      const site = await nativeState(tx, scope, binding.siteId);
      return {
        state: "complete",
        timezone: site.timezone,
        attribution: "first_observed_session_organic_search_v1",
        version: hash([binding, site.configVersion, site.conversionConfig]),
        comparisonKey: hash([
          "orbit-native",
          binding,
          site.timezone,
          "first_observed_session_organic_search_v1",
        ]),
        goals: site.conversionConfig.goals
          .filter((g) => g.enabled)
          .map((g) => ({
            externalGoalId: `${g.id}:${g.revision}`,
            label: g.name,
          })),
        warnings: ["NATIVE_CONFIGURATION_CATALOG"],
      };
    } catch {
      return unavailable;
    }
  },
  async read(tx, scope, binding, request) {
    if (binding.provider !== "native") return null;
    const before = await nativeOrganicAnalytics.describe(tx, scope, binding);
    if (!before.version || before.version !== request.version) return null;
    const site = await nativeState(tx, scope, binding.siteId);
    const store = analyticsReportStore(),
      tenant = {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        siteId: binding.siteId,
      };
    try {
      const remote = await store.getSite(tenant);
      if (
        !remote ||
        remote.id !== site.id ||
        remote.workspaceId !== scope.workspaceId ||
        remote.projectId !== scope.projectId ||
        remote.trackingId !== site.trackingId
      )
        return null;
      if (
        remote.configVersion !== site.configVersion ||
        (remote.timezone ?? "UTC") !== site.timezone
      )
        throw new DomainError("ANALYTICS_CONFIGURATION_PENDING", 409);
      const query = analyticsReportQuery.parse({
        ...request.period,
        filterSource: "organic_search",
        dimension: "entry",
        limit: 200,
      });
      const raw = await store.readConversions(
        tenant,
        analyticsStoreInput(query, site.timezone),
      );
      const report = analyticsConfigurationQuality(raw, remote);
      const dates = coverage(
        request.period.startDate,
        request.period.endDate,
        report.quality.missingDays,
      );
      const goals = report.goals
        .filter((g) =>
          request.goalIds.includes(`${g.goalId}:${g.goalRevision}`),
        )
        .map((g) => ({
          externalGoalId: `${g.goalId}:${g.goalRevision}`,
          visits: report.metrics.sessions,
          convertedVisits:
            report.metrics.sessions === null || g.conversions === null
              ? null
              : g.convertedSessions,
          conversions: g.conversions,
          rate: g.conversionRate,
          coverage: dates,
        }));
      const after = await nativeOrganicAnalytics.describe(tx, scope, binding);
      if (after.version !== request.version) return null;
      return {
        metricDefinition: report.metricDefinition,
        state: report.quality.status === "empty" ? "not_imported" : "partial",
        timezone: site.timezone,
        visits: report.metrics.sessions,
        pageViews: report.metrics.pageviews,
        conversions: report.totals.conversions,
        conversionRate: report.totals.conversionRate,
        coverage: dates,
        pageCoverage: dates,
        dataThrough: report.dataThrough,
        landingPages: report.rows
          .filter((row) => !request.page || row.key === request.page)
          .map((row) => ({ url: row.key, visits: row.sessions })),
        goals,
        warnings: [
          ...new Set([
            ...report.quality.reasons,
            "NATIVE_OBSERVATION_COVERAGE_NOT_CENSUS",
          ]),
        ],
      };
    } finally {
      await store.close();
    }
  },
};
