import {
  readProviderSelection,
  changeProviderSelection,
  readPrimaryAnalytics,
} from "./provider-selection.ts";
import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { ANALYTICS_READ, ANALYTICS_MANAGE } from "./permissions.ts";
import { readAnalyticsComparison } from "./comparison.ts";
export const analyticsComparisonRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  const params = z.object({ projectId: z.uuid(), siteId: z.uuid() });
  app.get(
    "/api/projects/:projectId/analytics/sites/:siteId/provider-selection",
    async (req, reply) => {
      const { projectId, siteId } = params.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
      reply.header("cache-control", "no-store");
      return readProviderSelection(scope, siteId);
    },
  );
  app.put(
    "/api/projects/:projectId/analytics/sites/:siteId/provider-selection",
    async (req, reply) => {
      const { projectId, siteId } = params.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, ANALYTICS_MANAGE);
      reply.header("cache-control", "no-store");
      return changeProviderSelection(scope, siteId, req.body);
    },
  );
  app.get(
    "/api/projects/:projectId/analytics/sites/:siteId/primary-report",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { projectId, siteId } = params.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
      reply.header("cache-control", "no-store");
      return readPrimaryAnalytics(scope, siteId, req.query);
    },
  );
  app.get(
    "/api/projects/:projectId/analytics/sites/:siteId/comparison",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { projectId, siteId } = z
        .object({ projectId: z.uuid(), siteId: z.uuid() })
        .parse(req.params);
      const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
      reply.header("cache-control", "no-store");
      return readAnalyticsComparison(scope, siteId, req.query);
    },
  );
};
