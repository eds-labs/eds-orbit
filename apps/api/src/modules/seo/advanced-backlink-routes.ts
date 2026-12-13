import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { backlinkSavedQuery } from "./advanced-backlink-contract.ts";
import { listSeoBacklinkResearch } from "./advanced-backlink.ts";
import { SEO_READ } from "./permissions.ts";

const params = z.object({ projectId: z.uuid(), websiteId: z.uuid() });

export const advancedBacklinkRoutes: RoutesContribution = ({ app, auth }) => {
  app.get(
    "/api/projects/:projectId/seo/websites/:websiteId/backlinks",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request) => {
      const { projectId, websiteId } = params.parse(request.params);
      const scope = await scopeFor(auth, request, projectId, SEO_READ);
      const input = backlinkSavedQuery.parse(request.query);
      return scoped(scope.workspaceId, scope.projectId, (tx) =>
        listSeoBacklinkResearch(tx, scope, websiteId, input),
      );
    },
  );
};
