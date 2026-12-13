import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import {
  competitivePage,
  competitiveResearchQuery,
  competitorQuery,
  competitorWrite,
  nativeCompetitiveRequest,
  paidCompetitiveRequest,
  rankHistoryQuery,
  trackingRun,
  trackingSave,
  trackingState,
  trackingTerms,
} from "./competitive-contract.ts";
import {
  estimateCompetitiveResearch,
  estimateStoredTracking,
  estimateTracking,
  getCompetitiveResearch,
  listCompetitiveResearch,
  requestCompetitiveResearch,
  runTracking,
  saveTracking,
  setTrackingState,
} from "./competitive-research.ts";
import {
  listCompetitors,
  listRankHistory,
  listTracking,
  rankSummary,
  saveCompetitor,
} from "./competitive-store.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import {
  dataForSeoSerpCountryCodes,
  dataForSeoSerpLanguages,
  dataForSeoSerpLocations,
} from "./provider/index.ts";
import { requireSeoAccess } from "./gate.ts";
import { seoSite } from "./intelligence-store.ts";

export const competitiveBase =
  "/api/projects/:projectId/seo/websites/:websiteId/competitive-intelligence";
const ids = z.object({ projectId: z.uuid(), websiteId: z.uuid() });
const withId = ids.extend({ id: z.uuid() });
const options = (max: number) => ({
  config: { rateLimit: { max, timeWindow: "1 minute" } },
  bodyLimit: 50_000,
});

export const competitiveRoutes: RoutesContribution = ({ app, auth }) => {
  function handle<T>(
    permission: typeof SEO_READ,
    execute: (
      tx: DbTx,
      scope: Scope,
      site: string,
      req: FastifyRequest,
    ) => Promise<T>,
  ) {
    return async (req: FastifyRequest) => {
      const { projectId, websiteId } = ids.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, permission);
      return scoped(scope.workspaceId, scope.projectId, (tx) =>
        execute(tx, scope, websiteId, req),
      );
    };
  }

  app.get(
    competitiveBase + "/tracking",
    options(60),
    handle(SEO_READ, (tx, scope, site, req) =>
      listTracking(tx, scope, site, competitivePage.parse(req.query)),
    ),
  );
  app.post(
    competitiveBase + "/tracking/estimate",
    options(20),
    handle(SEO_MANAGE, (tx, scope, site, req) =>
      estimateTracking(tx, scope, site, trackingTerms.parse(req.body)),
    ),
  );
  app.get(
    competitiveBase + "/tracking/:id/estimate",
    options(20),
    handle(SEO_MANAGE, (tx, scope, site, req) =>
      estimateStoredTracking(tx, scope, site, withId.parse(req.params).id),
    ),
  );
  app.post(
    competitiveBase + "/tracking",
    options(15),
    handle(SEO_MANAGE, (tx, scope, site, req) =>
      saveTracking(tx, scope, site, trackingSave.parse(req.body)),
    ),
  );
  app.patch(
    competitiveBase + "/tracking/:id",
    options(20),
    handle(SEO_MANAGE, (tx, scope, site, req) =>
      setTrackingState(
        tx,
        scope,
        site,
        withId.parse(req.params).id,
        trackingState.parse(req.body).enabled,
      ),
    ),
  );
  app.post(
    competitiveBase + "/tracking/:id/run",
    options(12),
    handle(SEO_MANAGE, (tx, scope, site, req) =>
      runTracking(
        tx,
        scope,
        site,
        withId.parse(req.params).id,
        trackingRun.parse(req.body),
      ),
    ),
  );
  app.get(
    competitiveBase + "/rank-history",
    options(60),
    handle(SEO_READ, (tx, scope, site, req) =>
      listRankHistory(tx, scope, site, rankHistoryQuery.parse(req.query)),
    ),
  );
  app.get(
    competitiveBase + "/rank-summary",
    options(45),
    handle(SEO_READ, (tx, scope, site) => rankSummary(tx, scope, site)),
  );
  app.get(
    competitiveBase + "/competitors",
    options(60),
    handle(SEO_READ, (tx, scope, site, req) =>
      listCompetitors(tx, scope, site, competitorQuery.parse(req.query)),
    ),
  );
  app.post(
    competitiveBase + "/competitors",
    options(25),
    handle(SEO_MANAGE, (tx, scope, site, req) =>
      saveCompetitor(tx, scope, site, competitorWrite.parse(req.body)),
    ),
  );
  app.get(
    competitiveBase + "/research",
    options(60),
    handle(SEO_READ, (tx, scope, site, req) =>
      listCompetitiveResearch(
        tx,
        scope,
        site,
        competitiveResearchQuery.parse(req.query),
      ),
    ),
  );
  app.get(
    competitiveBase + "/research/:id",
    options(90),
    handle(SEO_READ, (tx, scope, site, req) =>
      getCompetitiveResearch(tx, scope, site, withId.parse(req.params).id),
    ),
  );
  app.post(
    competitiveBase + "/research/estimate",
    options(25),
    handle(SEO_MANAGE, (tx, scope, site, req) =>
      estimateCompetitiveResearch(
        tx,
        scope,
        site,
        nativeCompetitiveRequest.parse(req.body),
      ),
    ),
  );
  app.post(
    competitiveBase + "/research",
    options(12),
    handle(SEO_MANAGE, (tx, scope, site, req) => {
      const {
        approvedEstimateMicros,
        quoteBinding,
        idempotencyKey,
        ...request
      } = paidCompetitiveRequest.parse(req.body);
      return requestCompetitiveResearch(tx, scope, site, request, {
        approvedEstimateMicros,
        quoteBinding,
        idempotencyKey,
      });
    }),
  );
  app.get(
    competitiveBase + "/markets",
    options(40),
    handle(SEO_READ, async (tx, scope, site) => {
      await requireSeoAccess(tx, scope, SEO_READ, "professional");
      await seoSite(tx, scope, site);
      return {
        countries: Object.entries(dataForSeoSerpCountryCodes).map(
          ([country, code]) => ({ country, code }),
        ),
        languages: [...dataForSeoSerpLanguages],
        locations: Object.entries(dataForSeoSerpLocations).map(
          ([code, value]) => ({ code: Number(code), ...value }),
        ),
      };
    }),
  );
};
