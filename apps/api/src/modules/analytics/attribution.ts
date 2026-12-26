import { attributionResponseRef } from "../../platform/analytics/attribution-http-schema.ts";
import { z } from "zod";
import {
  analyticsAttributionQueryFields,
  type AnalyticsSiteAttributionReport,
} from "../../../../../packages/module-contracts/src/analytics-attribution.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { ANALYTICS_READ } from "./permissions.ts";
import { reportPeriod } from "./report-contract.ts";
import {
  analyticsConfigurationQuality,
  withAuthorizedAnalyticsStore,
} from "./reports.ts";

const params = z.strictObject({ projectId: z.uuid(), siteId: z.uuid() });
export const analyticsAttributionQuery = analyticsAttributionQueryFields.refine(
  (value) => {
    const hasDates =
      value.startDate !== undefined || value.endDate !== undefined;
    const hasAliases = value.from !== undefined || value.to !== undefined;
    const start = value.startDate ?? value.from;
    const end = value.endDate ?? value.to;
    if (hasDates && hasAliases) return false;
    if (!start && !end) return true;
    if (!start || !end) return false;
    const days = (Date.parse(end) - Date.parse(start)) / 86_400_000;
    return days >= 0 && days < 366;
  },
  "ATTRIBUTION_DATE_PAIR_MAX_366_DAYS",
);

export async function readAnalyticsAttribution(
  scope: Scope,
  id: string,
  input: unknown,
): Promise<AnalyticsSiteAttributionReport> {
  const { from, to, startDate, endDate, ...query } =
    analyticsAttributionQuery.parse(input);
  const { result, site, remote } = await withAuthorizedAnalyticsStore(
    scope,
    id,
    (store, tenant, site) =>
      store.readAttribution(tenant, {
        ...query,
        ...reportPeriod(
          { startDate: startDate ?? from, endDate: endDate ?? to },
          site.timezone,
        ),
        timezone: site.timezone,
        ...(query.campaignId && { campaignId: query.campaignId.toLowerCase() }),
        ...(query.macroGoalId && {
          macroGoalId: query.macroGoalId.toLowerCase(),
        }),
      }),
  );
  return { ...analyticsConfigurationQuality(result, remote), site };
}

export const analyticsAttributionRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  app.get(
    "/api/projects/:projectId/analytics/sites/:siteId/attribution",
    {
      attachValidation: true,
      config: {
        rateLimit: { max: 60, timeWindow: "1 minute" },
        openApiResponse: "declared",
      },
      schema: {
        querystring: z.toJSONSchema(analyticsAttributionQueryFields, {
          target: "draft-7",
          io: "input",
        }),
        response: { 200: attributionResponseRef },
      },
    },
    async (req, reply) => {
      const { projectId, siteId } = params.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
      reply.header("cache-control", "no-store");
      return readAnalyticsAttribution(scope, siteId, req.query);
    },
  );
};
