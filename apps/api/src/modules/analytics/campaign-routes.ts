import {
  campaignCreateInput,
  campaignLinkInput,
  savedCampaign,
} from "./campaign-contract.ts";
import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { ANALYTICS_MANAGE, ANALYTICS_READ } from "./permissions.ts";
import {
  appendAnalyticsCampaign,
  linkAnalyticsCampaign,
  readAnalyticsCampaigns,
} from "./service.ts";

const PARAMS = z.object({ projectId: z.uuid(), siteId: z.uuid() });
const LINK_PARAMS = PARAMS.extend({ campaignId: z.uuid() });
const BASE =
  "/api/projects/:projectId/analytics/sites/:siteId/campaign-catalog";
const declared = {
  openApiResponse: "declared" as const,
  rateLimit: { max: 30, timeWindow: "1 minute" },
};
const jsonSchema = (schema: z.ZodType, io: "input" | "output" = "output") =>
  z.toJSONSchema(schema, { target: "draft-7", io });

export const analyticsCampaignRoutes: RoutesContribution = ({ app, auth }) => {
  app.get(
    BASE,
    {
      attachValidation: true,
      config: declared,
      schema: {
        response: {
          200: jsonSchema(
            z.strictObject({
              campaigns: z.array(savedCampaign),
              canManage: z.boolean(),
            }),
          ),
        },
      },
    },
    async (req, reply) => {
      const { projectId, siteId } = PARAMS.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
      reply.header("cache-control", "no-store");
      return scoped(scope.workspaceId, scope.projectId, (tx) =>
        readAnalyticsCampaigns(tx, scope, siteId),
      );
    },
  );

  app.post(
    BASE,
    {
      attachValidation: true,
      config: declared,
      schema: {
        body: jsonSchema(campaignCreateInput, "input"),
        response: { 201: jsonSchema(savedCampaign) },
      },
    },
    async (req, reply) => {
      const { projectId, siteId } = PARAMS.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, ANALYTICS_MANAGE);
      reply.header("cache-control", "no-store");
      const result = await scoped(scope.workspaceId, scope.projectId, (tx) =>
        appendAnalyticsCampaign(tx, scope, siteId, req.body),
      );
      return reply.code(201).send(result);
    },
  );

  app.post(
    `${BASE}/:campaignId/link`,
    {
      attachValidation: true,
      config: declared,
      schema: {
        body: jsonSchema(campaignLinkInput, "input"),
        response: {
          200: jsonSchema(
            z.strictObject({ url: z.string(), campaignId: z.uuid() }),
          ),
        },
      },
    },
    async (req, reply) => {
      const { projectId, siteId, campaignId } = LINK_PARAMS.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
      reply.header("cache-control", "no-store");
      return scoped(scope.workspaceId, scope.projectId, (tx) =>
        linkAnalyticsCampaign(tx, scope, siteId, campaignId, req.body),
      );
    },
  );
};
