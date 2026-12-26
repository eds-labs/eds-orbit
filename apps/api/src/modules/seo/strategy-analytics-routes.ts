import { attributionResponseRef } from "../../platform/analytics/attribution-http-schema.ts";
import { attributionSelection } from "../../platform/analytics/providers.ts";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import {
  archiveSeoOutcomeGoal,
  loadSeoOutcomeAnalytics,
  loadSeoAttribution,
  readSeoOutcomeGoalCatalog,
  saveSeoOutcomeGoal,
} from "./strategy-analytics.ts";
import {
  seoOutcomeGoalInput,
  seoOutcomeQuery,
} from "./strategy-analytics-contract.ts";

const base = "/api/projects/:projectId/seo/websites/:websiteId/analytics";
const ids = z.object({ projectId: z.uuid(), websiteId: z.uuid() });
const goalIds = ids.extend({ mappingId: z.uuid() });
const limited = (max: number) => ({
  config: { rateLimit: { max, timeWindow: "1 minute" } },
  bodyLimit: 12_000,
});

const seoAttributionQuery = z.strictObject({
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  page: z.url().max(2048).optional(),
  campaignId: attributionSelection.campaignId,
  attributionDimension: attributionSelection.attributionDimension,
  macroGoalId: attributionSelection.macroGoalId,
});
const seoAttributionResponse = {
  type: "object",
  required: ["attribution"],
  properties: { attribution: attributionResponseRef },
};
export const strategyAnalyticsRoutes: RoutesContribution = ({ app, auth }) => {
  const authorize = async (
    req: FastifyRequest,
    permission: typeof SEO_READ,
  ) => {
    const { projectId, websiteId } = ids.parse(req.params);
    return {
      websiteId,
      scope: await scopeFor(auth, req, projectId, permission),
    };
  };

  app.get(base, limited(35), async (req) => {
    const { websiteId, scope } = await authorize(req, SEO_READ);
    return loadSeoOutcomeAnalytics(
      scope,
      websiteId,
      seoOutcomeQuery.parse(req.query),
    );
  });

  app.get(
    base + "/attribution",
    {
      ...limited(35),
      attachValidation: true,
      config: { ...limited(35).config, openApiResponse: "declared" },
      schema: {
        querystring: z.toJSONSchema(seoAttributionQuery, {
          target: "draft-7",
          io: "input",
        }),
        response: {
          200: seoAttributionResponse,
        },
      },
    },
    async (req, reply) => {
      const { websiteId, scope } = await authorize(req, SEO_READ);
      const query = seoAttributionQuery.parse(req.query);
      reply.header("cache-control", "no-store");
      return loadSeoAttribution(scope, websiteId, query);
    },
  );
  app.get(base + "/goals", limited(35), async (req) => {
    const { websiteId, scope } = await authorize(req, SEO_READ);
    return scoped(scope.workspaceId, scope.projectId, (tx) =>
      readSeoOutcomeGoalCatalog(tx, scope, websiteId),
    );
  });

  app.post(base + "/goals", limited(20), async (req) => {
    const { websiteId, scope } = await authorize(req, SEO_MANAGE);
    const input = seoOutcomeGoalInput.parse(req.body);
    return scoped(scope.workspaceId, scope.projectId, (tx) =>
      saveSeoOutcomeGoal(tx, scope, websiteId, input),
    );
  });

  app.delete(base + "/goals/:mappingId", limited(20), async (req) => {
    const { websiteId, scope } = await authorize(req, SEO_MANAGE);
    const { mappingId } = goalIds.parse(req.params);
    return scoped(scope.workspaceId, scope.projectId, (tx) =>
      archiveSeoOutcomeGoal(tx, scope, websiteId, mappingId),
    );
  });
};
