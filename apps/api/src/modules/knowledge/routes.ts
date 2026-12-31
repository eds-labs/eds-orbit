import { refreshRunWhere } from "../../platform/knowledge/index-refresh-authority.ts";
import { indexRefreshStatus } from "./index-refresh.ts";
import { z } from "zod";
import { workspaceSummary, owner, getKnowledgePreview } from "./workspace.ts";
import { githubStatus, githubRepositories, finishGithub } from "./github.ts";
import { scoped } from "../../../../../packages/db/src/index.ts";
import {
  sourceExpiry,
  tracksFreshness,
} from "../../../../../packages/knowledge/src/freshness.ts";
import {
  describeIndexGenerations,
  validateActiveIndexEvaluation,
} from "../../../../../packages/knowledge/src/index.ts";
import { knowledgeIndexStatus } from "../../platform/knowledge/index-status.ts";
import {
  evaluationSetEstimate,
  latestEvaluations,
} from "../../platform/knowledge/evaluation-set.ts";
import {
  evaluationCaseInput,
  evaluationRunInput,
  evaluationRunPage,
  getEvaluationCase,
  getEvaluationRun,
  listEvaluationRuns,
} from "../../platform/knowledge/evaluation-diagnostics.ts";
import {
  duplicateCandidatePage,
  knowledgeDuplicateCandidates,
  knowledgeSourceHealth,
  sourceHealthPage,
} from "../../platform/knowledge/source-health.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import {
  PROJECT_OWN,
  PROJECT_WRITE,
} from "../../platform/tenancy/permissions.ts";
import { releaseImpact } from "../../platform/knowledge/release-impact.ts";
import { data, list, entity } from "../../shared.ts";

/**
 * The knowledge module's read routes (WP3.3), moved unchanged from
 * server.ts at their existing paths. While the module is off they answer
 * 404 MODULE_DISABLED through the platform's route guard (WP2.4).
 */
export const knowledgeRoutes: RoutesContribution = ({ app, auth }) => {
  app.get("/api/projects/:projectId/knowledge-workspace", async (req) => {
    const { projectId } = req.params as { projectId: string };
    return workspaceSummary(await scopeFor(auth, req, projectId));
  });
  app.get("/api/projects/:projectId/knowledge/github", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    await owner(scope);
    return githubStatus(scope);
  });
  app.get(
    "/api/projects/:projectId/knowledge/github/repositories",
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      await owner(scope);
      return githubRepositories(
        scope,
        z.object({ connectionId: z.uuid() }).parse(req.query).connectionId,
      );
    },
  );
  app.get(
    "/api/projects/:projectId/knowledge/github/callback",
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      await owner(scope);
      const query = z
        .object({
          code: z.string().min(1).max(500),
          state: z.string().min(20).max(200),
        })
        .parse(req.query);
      const draftId = await finishGithub(scope, query.state, query.code);
      return reply.redirect(
        `/p/${projectId}/knowledge/import?github=connected${draftId ? `&draft=${draftId}` : ""}`,
      );
    },
  );
  app.get(
    "/api/projects/:projectId/knowledge/proposals/:id/history",
    async (req) => {
      const { projectId, id } = req.params as { projectId: string; id: string };
      const scope = await scopeFor(auth, req, projectId);
      return scoped(scope.workspaceId, projectId, async (tx) => {
        await entity(tx, scope, "knowledge_proposals", z.uuid().parse(id));
        return {
          items: await tx.entityVersion.findMany({
            where: { entityId: id, projectId, workspaceId: scope.workspaceId },
            orderBy: { version: "desc" },
            take: 100,
          }),
        };
      });
    },
  );
  app.get("/api/projects/:projectId/knowledge/previews/:id", async (req) => {
    const { projectId, id } = req.params as { projectId: string; id: string };
    return getKnowledgePreview(
      await scopeFor(auth, req, projectId, PROJECT_OWN),
      z.uuid().parse(id),
    );
  });
  app.get("/api/projects/:projectId/knowledge-health", async (req) => {
    const { projectId } = req.params as any,
      scope = await scopeFor(auth, req, projectId);
    return scoped(scope.workspaceId, projectId, async (tx) => {
      const facts = await list(tx, scope, "facts"),
        sources = await list(tx, scope, "sources"),
        contents = await list(tx, scope, "content");
      return {
        conflicts: facts.filter((x) => data(x).status === "conflicting"),
        expiredFacts: facts.filter(
          (x) =>
            data(x).validUntil && new Date(data(x).validUntil) <= new Date(),
        ),
        failedImports: (await list(tx, scope, "jobs")).filter(
          (x) => data(x).topic === "ingestion" && data(x).status === "failed",
        ),
        staleSources: sources.filter(
          (x) =>
            tracksFreshness(data(x)) &&
            sourceExpiry(data(x), Date.now()).state === "stale",
        ),
        missingEvidence: contents.filter(
          (x) => data(x).status === "needs_review",
        ),
        impacts: contents.filter((x) => data(x).status === "needs_review"),
        // Per source: can its documents be found now, and why not
        // (plans/knowledge-indexing-repair.md).
        indexStatus: await knowledgeIndexStatus(tx, scope),
      };
    });
  });
  app.get("/api/projects/:projectId/documents", async (req) => {
    const { projectId } = req.params as any,
      scope = await scopeFor(auth, req, projectId);
    return scoped(scope.workspaceId, projectId, async (tx) => ({
      items: await tx.knowledgeDocument.findMany({
        where: { projectId },
        include: {
          versions: { include: { chunks: true }, orderBy: { version: "desc" } },
        },
        take: 200,
      }),
    }));
  });
  // What a corpus change would block now (released-post watch, C). Writers
  // may change the corpus (import), so they may ask; the posts' details
  // follow the caller's Marketing role, the count does not.
  app.get("/api/projects/:projectId/knowledge/release-impact", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_WRITE);
    return scoped(scope.workspaceId, projectId, (tx) =>
      releaseImpact(tx, scope),
    );
  });
  const queryLimit = z.coerce.number().int().min(1).max(20).default(10);
  app.get("/api/projects/:projectId/knowledge/source-health", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    const args = sourceHealthPage
      .extend({ limit: queryLimit })
      .parse(req.query);
    return scoped(scope.workspaceId, projectId, (tx) =>
      knowledgeSourceHealth(tx, scope, args),
    );
  });
  app.get(
    "/api/projects/:projectId/knowledge/duplicate-candidates",
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      const args = duplicateCandidatePage
        .extend({ limit: queryLimit })
        .parse(req.query);
      return scoped(scope.workspaceId, projectId, (tx) =>
        knowledgeDuplicateCandidates(tx, scope, args),
      );
    },
  );
  app.get("/api/projects/:projectId/knowledge/evaluation-runs", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    const args = evaluationRunPage.parse(req.query);
    return scoped(scope.workspaceId, projectId, (tx) =>
      listEvaluationRuns(tx, scope, args),
    );
  });
  app.get(
    "/api/projects/:projectId/knowledge/evaluation-runs/:runId",
    async (req) => {
      const { projectId, runId } = req.params as {
        projectId: string;
        runId: string;
      };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      const args = evaluationRunInput.parse({
        ...(req.query as object),
        runId,
      });
      return scoped(scope.workspaceId, projectId, (tx) =>
        getEvaluationRun(tx, scope, args),
      );
    },
  );
  app.get(
    "/api/projects/:projectId/knowledge/evaluation-runs/:runId/cases/:caseId",
    async (req) => {
      const { projectId, runId, caseId } = req.params as {
        projectId: string;
        runId: string;
        caseId: string;
      };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      const { referenceOffset } = req.query as { referenceOffset?: string };
      const args = evaluationCaseInput.parse({
        runId,
        caseId,
        referenceOffset,
      });
      return scoped(scope.workspaceId, projectId, (tx) =>
        getEvaluationCase(tx, scope, args, true),
      );
    },
  );
  app.get("/api/projects/:projectId/indexes", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    return scoped(scope.workspaceId, projectId, async (tx) => {
      const generations = await describeIndexGenerations(tx, scope);
      const evaluations = await latestEvaluations(tx, scope);
      const managed = await tx.entity.findMany({
        where: refreshRunWhere(scope),
        select: { data: true },
      });
      const managedIds = new Set(managed
        .filter((run) => ["running", "waiting_retry"].includes(data(run).status))
        .map((run) => data(run).indexId),
      );
      // The release gate's verdict on the active generation (LIVE_RAG_EVAL_REQUIRED).
      const live = await validateActiveIndexEvaluation(tx, scope);
      const items = [];
      for (const g of generations)
        items.push({
          ...g,
          evaluation: legacyIndexEvaluation(g.evaluation),
          managedRefresh:
            managedIds.has(g.id) && !["active", "retired"].includes(g.state),
          ...(g.id === live.indexId
            ? { liveEvaluation: { valid: live.valid, reasons: live.reasons } }
            : {}),
          // The newest evaluation record, with the review list while in review.
          evaluationRun: evaluations.get(g.id) ?? null,
          // What generating the test questions would cost (micro-USD).
          ...(!managedIds.has(g.id) &&
          ["ready_for_evaluation", "evaluation_failed"].includes(g.phase)
            ? {
                evaluationSetEstimateMicros: await evaluationSetEstimate(
                  tx,
                  scope,
                  g.id,
                ),
              }
            : {}),
        });
      const activeDocuments = await tx.knowledgeDocument.count({
        where: {
          workspaceId: scope.workspaceId,
          projectId,
          activeVersionId: { not: null },
        },
      });
      return {
        items,
        activeDocuments,
        refresh: await indexRefreshStatus(tx, scope),
      };
    });
  });
};

// Preserve the legacy result contract. New archived references are available
// only through the diagnostic read that checks rights again.
function legacyIndexEvaluation(raw: unknown) {
  if (
    !raw ||
    typeof raw !== "object" ||
    !("results" in raw) ||
    !Array.isArray(raw.results)
  )
    return raw;
  return {
    ...raw,
    results: raw.results.map(({ id, rank, forbiddenHits, kind }) => ({
      id,
      rank,
      forbiddenHits,
      kind,
    })),
  };
}
