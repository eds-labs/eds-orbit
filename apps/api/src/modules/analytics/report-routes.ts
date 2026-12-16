import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { ANALYTICS_READ } from "./permissions.ts";
import { readAnalyticsReport } from "./reports.ts";
const params = z.object({ projectId: z.uuid(), siteId: z.uuid() });
const BASE = "/api/projects/:projectId/analytics/sites/:siteId";
export const analyticsReportRoutes: RoutesContribution = ({ app, auth }) => {
  app.get(
    `${BASE}/report`,
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { projectId, siteId } = params.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
      reply.header("cache-control", "no-store");
      return readAnalyticsReport(scope, siteId, req.query);
    },
  );
  app.get(
    `${BASE}/realtime`,
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { projectId, siteId } = params.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
      z.strictObject({}).parse(req.query);
      reply.header("cache-control", "no-store");
      return readAnalyticsReport(scope, siteId, {}, true);
    },
  );
};
