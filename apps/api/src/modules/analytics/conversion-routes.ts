import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { ANALYTICS_READ, ANALYTICS_MANAGE } from "./permissions.ts";
import {
  readAnalyticsConversionConfig,
  changeAnalyticsConversionConfig,
} from "./service.ts";
import {
  readAnalyticsConversions,
  readAnalyticsFunnels,
  readAnalyticsGoals,
} from "./conversion-reports.ts";
const params = z.object({ projectId: z.uuid(), siteId: z.uuid() });
const base = "/api/projects/:projectId/analytics/sites/:siteId";
export const analyticsConversionRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  app.get(`${base}/conversion-config`, async (req, reply) => {
    const { projectId, siteId } = params.parse(req.params);
    const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
    reply.header("cache-control", "no-store");
    return scoped(scope.workspaceId, scope.projectId, (tx) =>
      readAnalyticsConversionConfig(tx, scope, siteId),
    );
  });
  app.put(`${base}/conversion-config`, async (req, reply) => {
    const { projectId, siteId } = params.parse(req.params);
    const scope = await scopeFor(auth, req, projectId, ANALYTICS_MANAGE);
    reply.header("cache-control", "no-store");
    return scoped(scope.workspaceId, scope.projectId, (tx) =>
      changeAnalyticsConversionConfig(tx, scope, siteId, req.body),
    );
  });
  for (const [path, read] of [
    ["conversions", readAnalyticsConversions],
    ["funnels", readAnalyticsFunnels],
  ] as const)
    app.get(
      `${base}/${path}`,
      { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
      async (req, reply) => {
        const { projectId, siteId } = params.parse(req.params);
        const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
        reply.header("cache-control", "no-store");
        return read(scope, siteId, req.query);
      },
    );
  app.get(`${base}/goals`, async (req, reply) => {
    const { projectId, siteId } = params.parse(req.params);
    const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
    z.strictObject({}).parse(req.query);
    reply.header("cache-control", "no-store");
    return readAnalyticsGoals(scope, siteId);
  });
};
