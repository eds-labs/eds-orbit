import {
  attributedCampaignPerformance,
  readCampaignCosts,
} from "./campaign-costs.ts";
import { hasAttributionSelection } from "../../platform/analytics/providers.ts";
import { readAnalyticsAttribution } from "./attribution.ts";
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
import { conversionV2 } from "../../../../../packages/analytics-store/src/conversion-report-v2.ts";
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
  const config = siteInput.parse(state.config);
  if (config.trafficClass === "test")
    throw new DomainError("ANALYTICS_TEST_SITE_REPORT_ONLY", 409);
  return {
    id: row.id,
    configVersion: state.configVersion,
    trackingId: state.trackingId,
    ...config,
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
    if (hasAttributionSelection(request)) {
      const attribution = await readAnalyticsAttribution(
        scope,
        binding.siteId,
        {
          startDate: request.startDate,
          endDate: request.endDate,
          model: request.attributionModel,
          dimension: request.attributionDimension,
          campaignId: request.campaignId,
          macroGoalId: request.macroGoalId,
          page: request.page,
          source: request.source,
        },
      );
      const cost =
        request.includeCampaignCosts && attribution.campaignId
          ? await readCampaignCosts(
              scope,
              binding.siteId,
              attribution.campaignId,
              attribution.period,
            )
          : null;
      return {
        binding,
        source: attribution.source,
        ...(request.includeCampaignCosts && {
          performance: attributedCampaignPerformance(attribution, cost),
        }),
        metricDefinition: attribution.metricDefinition,
        attribution,
        period: attribution.period,
        dataThrough: attribution.dataThrough,
        quality: { ...attribution.quality, missingDays: [] },
        // Attributed groups overlap at visitor and session level.
        metrics: {
          pageviews: null,
          sessions: null,
          visitors: null,
          conversions: null,
          convertedSessions: null,
          revenue: null,
        },
        rows: attribution.rows.map((row) => ({
          key: row.key,
          label: row.label,
          pageviews: row.pageviews,
          sessions: row.sessions,
          visitors: row.visitors,
          events: row.events,
        })),
      };
    }
    const query = {
      startDate: request.startDate,
      endDate: request.endDate,
      dimension: request.dimension ?? "campaign",
      filterCampaign: request.campaign,
      filterPage: request.page,
      filterSource: request.source,
      limit: 200,
      ...(request.conversionDefinition && {
        conversionDefinition: request.conversionDefinition,
        conversionClass: request.conversionClass,
        conversionSource: request.conversionSource,
        outcomeKind: request.outcomeKind,
        goalId: request.goalId,
        goalRevision: request.goalRevision,
      }),
    };
    // The full independent read runs outside a Core transaction via the common live-authority wrapper.
    const report = await readAnalyticsConversions(scope, binding.siteId, query);
    const versioned = report.conversionBreakdown;
    const revenue = (
      versioned?.grossPaidByCurrency ?? report.totals.revenueByCurrency
    ).map((r) => ({
      currency: r.currency,
      revenueMicros: Number(r.amountMinor) * 10 ** (6 - r.minorUnitExponent),
    }));
    const selectedGoal =
      request.goalId && report.goals.length === 1 ? report.goals[0] : undefined;
    const attributionComplete = Boolean(
      versioned &&
      report.quality.status === "observed" &&
      !report.quality.reasons.includes("OPEN_PERIOD") &&
      versioned.confirmedAttributionComplete,
    );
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
      ...(versioned && {
        conversionDefinition: conversionV2,
        conversionBreakdown: versioned,
        conversionSelection: {
          goalId: selectedGoal?.goalId,
          goalRevision: selectedGoal?.goalRevision,
          kind: selectedGoal?.outcomeKind ?? request.outcomeKind,
          classification:
            selectedGoal?.classification ?? request.conversionClass,
          attributionComplete,
        },
      }),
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
        convertedSessions: versioned
          ? versioned.byClass[request.conversionClass ?? "macro"]
              .convertedSessions
          : report.metrics.sessions === null ||
              report.totals.conversions === null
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
        attribution: binding.conversionDefinition
          ? "first_observed_browser_session_organic_search_v2"
          : "first_observed_session_organic_search_v1",
        version: hash([binding, site.configVersion, site.conversionConfig]),
        comparisonKey: hash([
          "orbit-native",
          binding,
          site.timezone,
          binding.conversionDefinition
            ? "first_observed_browser_session_organic_search_v2"
            : "first_observed_session_organic_search_v1",
          ...(binding.conversionDefinition
            ? [binding.conversionDefinition]
            : []),
        ]),
        goals: site.conversionConfig.goals
          .filter(
            (g) =>
              g.enabled &&
              (binding.conversionDefinition || g.kind !== "business"),
          )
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
      const raw = await store.readConversions(tenant, {
        ...analyticsStoreInput(query, site.timezone),
        ...(binding.conversionDefinition && {
          conversionDefinition: binding.conversionDefinition,
        }),
      });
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
          visits: g.measurement
            ? g.measurement.eligibleSessions
            : report.metrics.sessions,
          convertedVisits: g.measurement
            ? g.measurement.convertedSessions
            : report.metrics.sessions === null || g.conversions === null
              ? null
              : g.convertedSessions,
          conversions: g.conversions,
          rate: g.conversionRate,
          coverage: dates,
        }));
      const after = await nativeOrganicAnalytics.describe(tx, scope, binding);
      if (after.version !== request.version) return null;
      return {
        metricDefinition:
          report.conversionDefinition ?? report.metricDefinition,
        state: report.quality.status === "empty" ? "not_imported" : "partial",
        timezone: site.timezone,
        visits: report.conversionBreakdown
          ? report.conversionBreakdown.byClass.macro.eligibleSessions
          : report.metrics.sessions,
        pageViews: report.metrics.pageviews,
        conversions: report.conversionBreakdown
          ? report.conversionBreakdown.byClass.macro.outcomes
          : report.totals.conversions,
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
