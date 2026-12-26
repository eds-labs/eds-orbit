import type { RoutesContribution } from "../../../platform/http/routes.ts";
import { scopeFor } from "../../../platform/tenancy/auth.ts";
import { SOCIAL_ANALYTICS_READ } from "../permissions.ts";
import {
  websiteAnalyticsQuery,
  websiteAttributionSchema,
  queryBinding,
} from "../../../platform/analytics/providers.ts";
import { readModuleWebsiteAnalytics } from "../../../platform/analytics/consumer.ts";
export const socialWebsiteAnalyticsRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  app.get(
    "/api/projects/:projectId/social/website-analytics",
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
      const scope = await scopeFor(auth, req, projectId, SOCIAL_ANALYTICS_READ);
      const query = websiteAnalyticsQuery.parse(req.query);
      reply.header("cache-control", "no-store");
      return readModuleWebsiteAnalytics(
        scope,
        "social",
        SOCIAL_ANALYTICS_READ,
        queryBinding(query),
        query,
      );
    },
  );
};
