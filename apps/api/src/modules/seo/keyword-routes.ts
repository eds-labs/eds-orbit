import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { keywordCosts, saveKeywordBudget } from "./keyword-budget.ts";
import {
  budgetInput,
  keywordAdoptInput,
  keywordBulkInput,
  keywordClusterInput,
  keywordEntry,
  keywordListQuery,
  keywordPatch,
  keywordResearchInput,
  providerInput,
} from "./keyword-contract.ts";
import {
  listKeywordProviders,
  saveKeywordProvider,
} from "./keyword-provider-settings.ts";
import {
  adoptKeywordResearch,
  estimateKeywordResearch,
  getKeywordResearch,
  listKeywordResearch,
  localKeywordResearch,
  requestKeywordResearch,
} from "./keyword-research.ts";
import {
  bulkPatchKeywords,
  getKeyword,
  importKeywords,
  listKeywordClusters,
  listKeywordFavorites,
  listKeywords,
  patchKeyword,
  saveKeyword,
  saveKeywordCluster,
  setKeywordFavorite,
} from "./keyword-store.ts";
import {
  prepareKeywordVisibility,
  type KeywordVisibilityProof,
} from "./keyword-visibility.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";

const base =
  "/api/projects/:projectId/seo/websites/:websiteId/keyword-intelligence";
const ids = z.object({ projectId: z.uuid(), websiteId: z.uuid() });
const withId = ids.extend({ id: z.uuid() });
const listResearchInput = z
  .object({
    limit: z.coerce.number().int().min(1).max(30).default(20),
    offset: z.coerce.number().int().min(0).max(100_000).default(0),
  })
  .strict();
const listCostInput = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(30),
    offset: z.coerce.number().int().min(0).max(100_000).default(0),
  })
  .strict();
const executeInput = keywordResearchInput
  .extend({
    approvedEstimateMicros: z.number().int().nonnegative().optional(),
    quoteBinding: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable()
      .optional(),
  })
  .superRefine((input, ctx) => {
    if (input.source.type === "searchConsole") return;
    for (const key of [
      "approvedEstimateMicros",
      "idempotencyKey",
      "quoteBinding",
    ] as const) {
      if (input[key] == null)
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "Required for paid research",
        });
    }
  });
const options = (max: number, bodyLimit = 200_000) => ({
  config: { rateLimit: { max, timeWindow: "1 minute" } },
  bodyLimit,
});

export const keywordIntelligenceRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  function handler<T>(
    permission: typeof SEO_READ,
    run: (
      tx: DbTx,
      scope: Scope,
      websiteId: string,
      req: FastifyRequest,
      proof?: KeywordVisibilityProof | null,
    ) => Promise<T>,
    withVisibility = false,
  ) {
    return async (req: FastifyRequest) => {
      const { projectId, websiteId } = ids.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, permission);
      const proof = withVisibility
        ? await prepareKeywordVisibility(scope, websiteId)
        : null;
      return scoped(scope.workspaceId, scope.projectId, (tx) =>
        run(tx, scope, websiteId, req, proof),
      );
    };
  }
  app.get(
    base + "/keywords",
    options(90),
    handler(
      SEO_READ,
      (tx, scope, site, req, proof) =>
        listKeywords(tx, scope, site, keywordListQuery.parse(req.query), proof),
      true,
    ),
  );
  app.get(
    base + "/keywords/:id",
    options(60),
    handler(
      SEO_READ,
      (tx, scope, site, req, proof) =>
        getKeyword(tx, scope, site, withId.parse(req.params).id, proof),
      true,
    ),
  );
  app.post(
    base + "/keywords",
    options(30),
    handler(SEO_MANAGE, (tx, scope, site, req) =>
      saveKeyword(tx, scope, site, keywordEntry.parse(req.body)),
    ),
  );
  app.patch(
    base + "/keywords/:id",
    options(30),
    handler(SEO_MANAGE, (tx, scope, site, req) =>
      patchKeyword(
        tx,
        scope,
        site,
        withId.parse(req.params).id,
        keywordPatch.parse(req.body),
      ),
    ),
  );
  app.patch(
    base + "/keywords",
    options(12),
    handler(SEO_MANAGE, (tx, scope, site, req) =>
      bulkPatchKeywords(tx, scope, site, keywordBulkInput.parse(req.body)),
    ),
  );
  app.post(
    base + "/import",
    options(6, 480_000),
    handler(SEO_MANAGE, (tx, scope, site, req) =>
      importKeywords(
        tx,
        scope,
        site,
        z
          .object({ items: z.array(keywordEntry).min(1).max(100) })
          .strict()
          .parse(req.body).items,
      ),
    ),
  );
  app.get(
    base + "/trends",
    options(60),
    handler(
      SEO_READ,
      (tx, scope, site, req, proof) =>
        listKeywords(
          tx,
          scope,
          site,
          keywordListQuery.parse({
            sort: "opportunity",
            direction: "desc",
            ...(req.query as object),
          }),
          proof,
        ),
      true,
    ),
  );
  app.get(
    base + "/clusters",
    options(45),
    handler(SEO_READ, (tx, scope, site) =>
      listKeywordClusters(tx, scope, site),
    ),
  );
  app.post(
    base + "/clusters",
    options(20),
    handler(SEO_MANAGE, (tx, scope, site, req) =>
      saveKeywordCluster(tx, scope, site, keywordClusterInput.parse(req.body)),
    ),
  );
  app.get(
    base + "/favorites",
    options(45),
    handler(SEO_READ, (tx, scope, site) =>
      listKeywordFavorites(tx, scope, site),
    ),
  );
  app.put(
    base + "/favorites/:id",
    options(60),
    handler(SEO_READ, (tx, scope, site, req) =>
      setKeywordFavorite(
        tx,
        scope,
        site,
        withId.parse(req.params).id,
        z.object({ favorite: z.boolean() }).strict().parse(req.body).favorite,
      ),
    ),
  );
  app.post(
    base + "/research/estimate",
    options(25),
    handler(SEO_MANAGE, (tx, scope, site, req) =>
      estimateKeywordResearch(
        tx,
        scope,
        site,
        keywordResearchInput.parse(req.body),
      ),
    ),
  );
  app.get(
    base + "/research",
    options(60),
    handler(SEO_MANAGE, (tx, scope, site, req) =>
      listKeywordResearch(tx, scope, site, listResearchInput.parse(req.query)),
    ),
  );
  app.post(base + "/research", options(12), async (req) => {
    const { projectId, websiteId } = ids.parse(req.params);
    const scope = await scopeFor(auth, req, projectId, SEO_MANAGE);
    const { approvedEstimateMicros, quoteBinding, ...input } =
      executeInput.parse(req.body);
    if (input.source.type === "searchConsole")
      return localKeywordResearch(scope, websiteId, input);
    return scoped(scope.workspaceId, scope.projectId, (tx) =>
      requestKeywordResearch(
        tx,
        scope,
        websiteId,
        input,
        approvedEstimateMicros,
        quoteBinding ?? undefined,
      ),
    );
  });
  app.get(
    base + "/research/:id",
    options(100),
    handler(SEO_MANAGE, (tx, scope, site, req) =>
      getKeywordResearch(tx, scope, site, withId.parse(req.params).id),
    ),
  );
  app.post(
    base + "/research/:id/adopt",
    options(12),
    handler(SEO_MANAGE, (tx, scope, site, req) =>
      adoptKeywordResearch(
        tx,
        scope,
        site,
        withId.parse(req.params).id,
        keywordAdoptInput.parse(req.body),
      ),
    ),
  );
  app.get(
    base + "/providers",
    options(30),
    handler(SEO_MANAGE, (tx, scope, site) =>
      listKeywordProviders(tx, scope, site),
    ),
  );
  app.put(
    base + "/providers/dataforseo",
    options(8),
    handler(SEO_MANAGE, (tx, scope, site, req) =>
      saveKeywordProvider(tx, scope, site, providerInput.parse(req.body)),
    ),
  );
  app.get(
    base + "/costs",
    options(35),
    handler(SEO_MANAGE, (tx, scope, site, req) => {
      const { limit, offset } = listCostInput.parse(req.query);
      return keywordCosts(tx, scope, site, limit, offset);
    }),
  );
  app.put(
    base + "/costs/budget",
    options(12),
    handler(SEO_MANAGE, (tx, scope, site, req) =>
      saveKeywordBudget(tx, scope, site, budgetInput.parse(req.body)),
    ),
  );
};
