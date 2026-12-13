import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { geoPromptPage, geoPromptWrite } from "./advanced-geo-contract.ts";
import {
  listGeoPlatforms,
  listGeoPrompts,
  readGeoHistory,
  saveGeoPrompt,
} from "./advanced-geo.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";

const base = "/api/projects/:projectId/seo/websites/:websiteId/geo";
const ids = z.object({ projectId: z.uuid(), websiteId: z.uuid() });
const promptParams = ids.extend({ id: z.uuid() });
const updateInput = geoPromptWrite.extend({
  expectedUpdatedAt: z.iso.datetime(),
});
const historyPage = z.strictObject({
  limit: z.coerce.number().int().min(1).max(30).default(20),
  offset: z.coerce.number().int().min(0).max(120).default(0),
});
const options = (max: number) => ({
  bodyLimit: 16_000,
  config: { rateLimit: { max, timeWindow: "1 minute" } },
});

export const advancedGeoRoutes: RoutesContribution = ({ app, auth }) => {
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
      const { projectId, websiteId } = ids.parse(request.params);
      const scope = await scopeFor(auth, request, projectId, permission);
      return scoped(scope.workspaceId, scope.projectId, (tx) =>
        execute(tx, scope, websiteId, request),
      );
    };

  app.get(
    base + "/platforms",
    options(40),
    withSite(SEO_READ, listGeoPlatforms),
  );
  app.get(
    base + "/prompts",
    options(45),
    withSite(SEO_READ, (tx, scope, websiteId, request) =>
      listGeoPrompts(tx, scope, websiteId, geoPromptPage.parse(request.query)),
    ),
  );
  app.post(
    base + "/prompts",
    options(15),
    withSite(SEO_MANAGE, (tx, scope, websiteId, request) =>
      saveGeoPrompt(tx, scope, websiteId, geoPromptWrite.parse(request.body)),
    ),
  );
  app.put(
    base + "/prompts/:id",
    options(15),
    withSite(SEO_MANAGE, (tx, scope, websiteId, request) => {
      const { expectedUpdatedAt, ...input } = updateInput.parse(request.body);
      return saveGeoPrompt(
        tx,
        scope,
        websiteId,
        input,
        promptParams.parse(request.params).id,
        expectedUpdatedAt,
      );
    }),
  );
  app.get(
    base + "/prompts/:id/history",
    options(30),
    withSite(SEO_READ, (tx, scope, websiteId, request) =>
      readGeoHistory(
        tx,
        scope,
        websiteId,
        promptParams.parse(request.params).id,
        historyPage.parse(request.query),
      ),
    ),
  );
};
