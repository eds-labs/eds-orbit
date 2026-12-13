import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import {
  applyClusterSuggestion,
  listClusterSuggestions,
} from "./competitive-content-clusters.ts";
import {
  clusterSuggestionApplication,
  clusterSuggestionQuery,
  contentPageDetailQuery,
  contentPageListQuery,
  manualContentPageInput,
} from "./competitive-content-contract.ts";
import {
  getContentInventoryPage,
  listContentInventory,
  prepareInventoryEvidence,
  saveManualContentPage,
} from "./competitive-content-inventory.ts";
import { listContentRecommendations } from "./competitive-content-recommendations.ts";
import type { KeywordVisibilityProof } from "./keyword-visibility.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";

const base =
  "/api/projects/:projectId/seo/websites/:websiteId/competitive-intelligence";
const scopeIds = z.object({ projectId: z.uuid(), websiteId: z.uuid() });
const limited = (max: number) => ({
  config: { rateLimit: { max, timeWindow: "1 minute" } },
  bodyLimit: 16_000,
});

export const competitiveContentRoutes: RoutesContribution = ({ app, auth }) => {
  function handler<T>(
    permission: typeof SEO_READ,
    run: (
      tx: DbTx,
      scope: Scope,
      websiteId: string,
      req: FastifyRequest,
      proof?: KeywordVisibilityProof | null,
    ) => Promise<T>,
    withPropertyEvidence = false,
  ) {
    return async (request: FastifyRequest) => {
      const { projectId, websiteId } = scopeIds.parse(request.params);
      const scope = await scopeFor(auth, request, projectId, permission);
      const proof = withPropertyEvidence
        ? await prepareInventoryEvidence(scope, websiteId)
        : null;
      return scoped(scope.workspaceId, scope.projectId, (tx) =>
        run(tx, scope, websiteId, request, proof),
      );
    };
  }
  app.get(
    base + "/inventory",
    limited(35),
    handler(
      SEO_READ,
      (tx, scope, site, req, proof) =>
        listContentInventory(
          tx,
          scope,
          site,
          contentPageListQuery.parse(req.query),
          proof,
        ),
      true,
    ),
  );
  app.get(
    base + "/inventory/detail",
    limited(35),
    handler(
      SEO_READ,
      (tx, scope, site, req, proof) =>
        getContentInventoryPage(
          tx,
          scope,
          site,
          contentPageDetailQuery.parse(req.query).url,
          proof,
        ),
      true,
    ),
  );
  app.put(
    base + "/inventory/manual",
    limited(20),
    handler(SEO_MANAGE, (tx, scope, site, req) =>
      saveManualContentPage(
        tx,
        scope,
        site,
        manualContentPageInput.parse(req.body),
      ),
    ),
  );
  app.get(
    base + "/clusters/suggestions",
    limited(25),
    handler(SEO_READ, (tx, scope, site, req) =>
      listClusterSuggestions(
        tx,
        scope,
        site,
        clusterSuggestionQuery.parse(req.query),
      ),
    ),
  );
  app.post(
    base + "/clusters/suggestions/apply",
    limited(15),
    handler(SEO_MANAGE, (tx, scope, site, req) =>
      applyClusterSuggestion(
        tx,
        scope,
        site,
        clusterSuggestionApplication.parse(req.body),
      ),
    ),
  );
  app.get(
    base + "/recommendations",
    limited(30),
    handler(
      SEO_READ,
      (tx, scope, site, req, proof) =>
        listContentRecommendations(
          tx,
          scope,
          site,
          clusterSuggestionQuery.parse(req.query),
          proof,
        ),
      true,
    ),
  );
};
