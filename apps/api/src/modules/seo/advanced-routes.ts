import {
  advancedBriefTemplate,
  listAdvancedInsights,
  recordAdvancedInsightMeasure,
} from "./advanced-insights.ts";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import {
  advancedListQuery,
  advancedPaidInput,
  advancedQuoteInput,
} from "./advanced-contract.ts";
import {
  estimateAdvancedResearch,
  getAdvancedResearch,
  listAdvancedResearch,
  requestAdvancedResearch,
} from "./advanced-research.ts";
import { requireSeoAccess } from "./gate.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { seoLicense } from "./seo-licensing.ts";

const base = "/api/projects/:projectId/seo";
const research = base + "/websites/:websiteId/advanced";
const project = z.object({ projectId: z.uuid() });
const site = project.extend({ websiteId: z.uuid() });
const entry = site.extend({ id: z.uuid() });
const insight = site.extend({ insightId: z.string().regex(/^[a-f0-9]{64}$/) });
const options = (max: number) => ({
  bodyLimit: 16000,
  config: { rateLimit: { max, timeWindow: "1 minute" } },
});

export const advancedSeoRoutes: RoutesContribution = ({ app, auth }) => {
  const withSite =
    <T>(
      permission: typeof SEO_READ,
      execute: (
        tx: DbTx,
        scope: Scope,
        websiteId: string,
        request: FastifyRequest,
      ) => Promise<T>,
    ) =>
    async (request: FastifyRequest) => {
      const { projectId, websiteId } = site.parse(request.params);
      const scope = await scopeFor(auth, request, projectId, permission);
      return scoped(scope.workspaceId, scope.projectId, (tx) =>
        execute(tx, scope, websiteId, request),
      );
    };
  app.get(base + "/entitlements", options(40), async (request) => {
    const { projectId } = project.parse(request.params);
    const scope = await scopeFor(auth, request, projectId, SEO_READ);
    return scoped(scope.workspaceId, scope.projectId, async (tx) =>
      seoLicense(await requireSeoAccess(tx, scope, SEO_READ)),
    );
  });
  app.post(
    research + "/estimate",
    options(20),
    withSite(SEO_MANAGE, (tx, scope, websiteId, request) =>
      estimateAdvancedResearch(
        tx,
        scope,
        websiteId,
        advancedQuoteInput.parse(request.body),
      ),
    ),
  );
  app.post(
    research + "/research",
    options(10),
    withSite(SEO_MANAGE, (tx, scope, websiteId, request) =>
      requestAdvancedResearch(
        tx,
        scope,
        websiteId,
        advancedPaidInput.parse(request.body),
      ),
    ),
  );
  app.get(
    research + "/research",
    options(30),
    withSite(SEO_READ, (tx, scope, websiteId, request) =>
      listAdvancedResearch(
        tx,
        scope,
        websiteId,
        advancedListQuery.parse(request.query),
        can(moduleScope(scope, "seo"), SEO_MANAGE),
      ),
    ),
  );
  app.get(
    research + "/research/:id",
    options(60),
    withSite(SEO_READ, (tx, scope, websiteId, request) =>
      getAdvancedResearch(
        tx,
        scope,
        websiteId,
        entry.parse(request.params).id,
        can(moduleScope(scope, "seo"), SEO_MANAGE),
      ),
    ),
  );
  app.get(
    research + "/insights",
    options(30),
    withSite(SEO_READ, (tx, scope, websiteId) =>
      listAdvancedInsights(tx, scope, websiteId),
    ),
  );
  app.get(
    research + "/insights/:insightId/brief-template",
    options(25),
    withSite(SEO_READ, (tx, scope, websiteId, request) =>
      advancedBriefTemplate(
        tx,
        scope,
        websiteId,
        insight.parse(request.params).insightId,
      ),
    ),
  );
  app.post(
    research + "/insights/:insightId/measure",
    options(15),
    withSite(SEO_MANAGE, (tx, scope, websiteId, request) =>
      recordAdvancedInsightMeasure(
        tx,
        scope,
        websiteId,
        insight.parse(request.params).insightId,
      ),
    ),
  );
};
