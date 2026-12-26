import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { ADS_ANALYTICS_READ } from "./permissions.ts";
import {
  websiteAnalyticsQuery,
  websiteAttributionSchema,
  queryBinding,
  type WebsiteAnalyticsResult,
} from "../../platform/analytics/providers.ts";
import { readModuleWebsiteAnalytics } from "../../platform/analytics/consumer.ts";
/** Measured campaign-period facts only; account lifetime spend is not an eligible source. */
export type CampaignCostFact = {
  workspaceId: string;
  projectId: string;
  campaign: string;
  startDate: string;
  endDate: string;
  timezone: string;
  currency: string;
  costMicros: number;
  clicks: number | null;
  complete: boolean;
  source: string;
  dataThrough: string;
};
export function campaignPerformance(
  report: WebsiteAnalyticsResult,
  scope: { workspaceId: string; projectId: string },
  campaign: string | undefined,
  cost: CampaignCostFact | null,
) {
  const unavailable = (reason: string) => ({
    costMicros: null,
    currency: null,
    cpcMicros: null,
    cpaMicros: null,
    roas: null,
    reasons: [reason],
  });
  if (!cost) return unavailable("COST_DATA_UNAVAILABLE");
  if (
    !campaign ||
    cost.workspaceId !== scope.workspaceId ||
    cost.projectId !== scope.projectId ||
    cost.campaign !== campaign ||
    cost.startDate !== report.period.startDate ||
    cost.endDate !== report.period.endDate ||
    cost.timezone !== report.period.timezone
  )
    return unavailable("COST_ATTRIBUTION_MISMATCH");
  if (
    !cost.complete ||
    !/^[A-Z]{3}$/.test(cost.currency) ||
    !Number.isSafeInteger(cost.costMicros) ||
    cost.costMicros < 0 ||
    (cost.clicks !== null &&
      (!Number.isSafeInteger(cost.clicks) || cost.clicks < 0)) ||
    !cost.source ||
    !Number.isFinite(Date.parse(cost.dataThrough))
  )
    return unavailable("COST_DATA_INCOMPLETE");
  const revenue = report.metrics.revenue;
  const matched =
    revenue?.length === 1 &&
    revenue[0]!.currency === cost.currency &&
    Number.isSafeInteger(revenue[0]!.revenueMicros) &&
    revenue[0]!.revenueMicros >= 0;
  const reasons = [
    ...(matched ? [] : ["REVENUE_CURRENCY_OR_COVERAGE_MISMATCH"]),
    ...(report.quality.status !== "observed"
      ? ["ANALYTICS_COVERAGE_INCOMPLETE"]
      : []),
  ];
  const v2 = report.conversionDefinition === "orbit-conversions-v2";
  const selection = report.conversionSelection;
  const cpaEligible =
    !v2 || Boolean(selection?.goalId && selection.classification === "macro");
  const roasEligible =
    !v2 ||
    Boolean(selection?.kind === "payment_completed" || !selection?.goalId);
  const reliable =
    report.quality.status === "observed" &&
    (!v2 || selection?.attributionComplete === true);
  if (!cpaEligible) reasons.push("CPA_MACRO_GOAL_REQUIRED");
  if (v2 && !selection?.attributionComplete)
    reasons.push("CONFIRMED_ATTRIBUTION_INCOMPLETE");
  return {
    costMicros: cost.costMicros,
    currency: cost.currency,
    cpcMicros:
      cost.clicks !== null && cost.clicks > 0
        ? cost.costMicros / cost.clicks
        : null,
    cpaMicros:
      reliable &&
      cpaEligible &&
      report.metrics.conversions !== null &&
      Number.isSafeInteger(report.metrics.conversions) &&
      report.metrics.conversions > 0
        ? cost.costMicros / report.metrics.conversions
        : null,
    roas:
      reliable && roasEligible && matched && cost.costMicros > 0
        ? revenue![0]!.revenueMicros / cost.costMicros
        : null,
    reasons,
  };
}
export const adsWebsiteAnalyticsRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  app.get(
    "/api/projects/:projectId/ads/website-analytics",
    {
      attachValidation: true,
      config: {
        rateLimit: { max: 30, timeWindow: "1 minute" },
        openApiResponse: "declared",
      },
      schema: websiteAttributionSchema,
    },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      const scope = await scopeFor(auth, req, projectId, ADS_ANALYTICS_READ);
      const query = websiteAnalyticsQuery.parse(req.query);
      reply.header("cache-control", "no-store");
      const report = await readModuleWebsiteAnalytics(
        scope,
        "ads",
        ADS_ANALYTICS_READ,
        queryBinding(query),
        { ...query, includeCampaignCosts: true },
      );
      if (report.attribution) return report;
      return {
        ...report,
        performance: campaignPerformance(report, scope, query.campaign, null),
      };
    },
  );
};
