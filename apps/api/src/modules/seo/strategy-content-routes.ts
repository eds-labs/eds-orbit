import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { prepareInventoryEvidence } from "./competitive-content-inventory.ts";
import type { KeywordVisibilityProof } from "./keyword-visibility.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import {
  listContentCmsTargets,
  proposeContentCmsHandoff,
} from "./strategy-content-cms.ts";
import {
  briefListQuery,
  cmsHandoffInput,
  contentQuery,
  createBriefInput,
  planBriefInput,
  reviseBriefInput,
} from "./strategy-content-contract.ts";
import { listContentOpportunities } from "./strategy-content-opportunities.ts";
import {
  createContentBrief,
  getContentBrief,
  getContentBriefRevision,
  listContentBriefs,
  reviseContentBrief,
  updateContentBriefPlan,
} from "./strategy-content-store.ts";

const base =
  "/api/projects/:projectId/seo/websites/:websiteId/strategy/content";
const ids = z.object({
  projectId: z.uuid(),
  websiteId: z.uuid(),
  briefId: z.uuid().optional(),
});
const briefId = (request: FastifyRequest) =>
  z.object({ briefId: z.uuid() }).parse(request.params).briefId;
const limit = (max: number) => ({
  config: { rateLimit: { max, timeWindow: "1 minute" } },
  bodyLimit: 160_000,
});

export const strategyContentRoutes: RoutesContribution = ({ app, auth }) => {
  const handler =
    <T>(
      permission: typeof SEO_READ,
      work: (
        tx: DbTx,
        scope: Scope,
        websiteId: string,
        request: FastifyRequest,
        proof?: KeywordVisibilityProof | null,
      ) => Promise<T>,
      evidence = false,
    ) =>
    async (request: FastifyRequest) => {
      const { projectId, websiteId } = ids.parse(request.params);
      const scope = await scopeFor(auth, request, projectId, permission);
      const proof = evidence
        ? await prepareInventoryEvidence(scope, websiteId)
        : null;
      return scoped(scope.workspaceId, scope.projectId, (tx) =>
        work(tx, scope, websiteId, request, proof),
      );
    };
  app.get(
    base + "/opportunities",
    limit(30),
    handler(
      SEO_READ,
      (tx, scope, site, request, proof) =>
        listContentOpportunities(
          tx,
          scope,
          site,
          contentQuery.parse(request.query),
          proof,
        ),
      true,
    ),
  );
  app.get(
    base + "/briefs",
    limit(40),
    handler(SEO_READ, (tx, scope, site, request) =>
      listContentBriefs(tx, scope, site, briefListQuery.parse(request.query)),
    ),
  );
  app.get(
    base + "/briefs/:briefId",
    limit(40),
    handler(SEO_READ, (tx, scope, site, request) =>
      getContentBrief(tx, scope, site, briefId(request), { includeCms: true }),
    ),
  );
  app.get(
    base + "/briefs/:briefId/revisions/:version",
    limit(40),
    handler(SEO_READ, (tx, scope, site, request) =>
      getContentBriefRevision(
        tx,
        scope,
        site,
        briefId(request),
        z
          .object({ version: z.coerce.number().int().min(1) })
          .parse(request.params).version,
      ),
    ),
  );
  app.post(
    base + "/briefs",
    limit(15),
    handler(SEO_MANAGE, (tx, scope, site, request) =>
      createContentBrief(tx, scope, site, createBriefInput.parse(request.body)),
    ),
  );
  app.post(
    base + "/briefs/:briefId/revisions",
    limit(20),
    handler(SEO_MANAGE, (tx, scope, site, request) =>
      reviseContentBrief(
        tx,
        scope,
        site,
        briefId(request),
        reviseBriefInput.parse(request.body),
      ),
    ),
  );
  app.patch(
    base + "/briefs/:briefId/plan",
    limit(20),
    handler(SEO_MANAGE, (tx, scope, site, request) =>
      updateContentBriefPlan(
        tx,
        scope,
        site,
        briefId(request),
        planBriefInput.parse(request.body),
      ),
    ),
  );
  app.get(
    base + "/cms/targets",
    limit(20),
    handler(SEO_READ, (tx, scope, site) =>
      listContentCmsTargets(tx, scope, site),
    ),
  );
  app.post(
    base + "/briefs/:briefId/cms",
    limit(10),
    handler(SEO_MANAGE, (tx, scope, site, request) =>
      proposeContentCmsHandoff(
        tx,
        scope,
        site,
        briefId(request),
        cmsHandoffInput.parse(request.body),
      ),
    ),
  );
};
