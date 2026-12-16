import type { RoutesContribution } from "../../../platform/http/routes.ts";
import { scopeFor } from "../../../platform/tenancy/auth.ts";
import { PROJECT_READ } from "../../../platform/tenancy/permissions.ts";
import {
  websiteAnalyticsQuery,
  queryBinding,
} from "../../../platform/analytics/providers.ts";
import { readModuleWebsiteAnalytics } from "../../../platform/analytics/consumer.ts";
export const marketingWebsiteAnalyticsRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  app.get(
    "/api/projects/:projectId/marketing/website-analytics",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      const scope = await scopeFor(auth, req, projectId, PROJECT_READ);
      const query = websiteAnalyticsQuery.parse(req.query);
      reply.header("cache-control", "no-store");
      return readModuleWebsiteAnalytics(
        scope,
        "marketing",
        PROJECT_READ,
        queryBinding(query),
        query,
      );
    },
  );
};
