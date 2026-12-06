import { publicEvaluationRun } from "../../platform/knowledge/evaluation-diagnostics.ts";
import { buildIndexBatch } from "../../platform/knowledge/reindex.ts";
import { runIndexEvaluation } from "../../platform/knowledge/index-evaluation.ts";
import { EVALUATION_SET_QUEUE, generateEvaluationSet } from "../../platform/knowledge/evaluation-set.ts";
import { knowledgeTeamSource } from "./team-source.ts";
import {
  knowledgeTelegramNotifications,
  knowledgeUserNotifications,
} from "./operations.ts";
import { runGithubRefresh } from "./github-refresh.ts";
import { indexRefreshScheduler } from "./index-refresh.ts";
import { runAnalysis } from "./workspace.ts";
import { knowledgeMcpTools, knowledgeMcpActions } from "./mcp-tools.ts";
import {
  knowledgeEvaluationActionTypes,
  knowledgeEvaluationTools,
} from "./evaluation-tools.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { knowledgeLinkTypes } from "./links.ts";
import { knowledgeActions } from "./actions.ts";
import { knowledgeRoutes } from "./routes.ts";
import { knowledgeActionPermissions } from "./permissions.ts";
import { knowledgeAttention } from "./attention.ts";
import { knowledgeGithubIntegrations } from "./github.ts";

/**
 * What the knowledge module plugs into the platform (WP2.1f, WP3.3): its
 * management actions and read routes. The knowledge services themselves
 * belong to the platform (platform/knowledge), so the assistant and other
 * modules keep them while this module is off.
 */
export const knowledgeContributions: ModuleContributions = {
  teamSource: knowledgeTeamSource,
  notifications: knowledgeTelegramNotifications,
  userNotifications: knowledgeUserNotifications,
  jobs: [
    // Management-only paid work; shared ingestion/retrieval stays in Platform.
    {
      queueClass: "reindex",
      handler: ({ scope, job, jobId }) =>
        buildIndexBatch(scope, job.resourceId, jobId).then(() => undefined),
    },
    {
      queueClass: "index_evaluation",
      handler: ({ scope, job, jobId }) =>
        runIndexEvaluation(scope, job.resourceId, jobId).then(() => undefined),
    },
    {
      // One batch of generated test questions per job (one model call).
      queueClass: EVALUATION_SET_QUEUE,
      leaseMs: 180000,
      handler: ({ scope, job, jobId }) =>
        generateEvaluationSet(scope, job.resourceId, jobId),
    },

    {
      queueClass: "knowledge_github_refresh",
      concurrency: 1,
      leaseMs: 300000,
      handler: ({ scope, job }) =>
        runGithubRefresh(
          scope,
          job.resourceId,
          String(job.approval),
          String(job.sponsorId),
        ),
    },
    {
      queueClass: "knowledge_analysis",
      concurrency: 1,
      leaseMs: 300000,
      handler: ({ scope, job }) => runAnalysis(scope, job.resourceId),
    },
  ],
  actions: knowledgeActions,
  scheduler: indexRefreshScheduler,
  // The live RAG evaluation over MCP (docs/MCP_PROJECT_ADMINISTRATION.md).
  tools: [...knowledgeMcpTools, ...knowledgeEvaluationTools],
  actionTypes: { ...knowledgeMcpActions, ...knowledgeEvaluationActionTypes },
  actionPermissions: knowledgeActionPermissions,
  routes: knowledgeRoutes,
  publicViews: { index_evaluations: publicEvaluationRun },
  // Stale and expiring sources, conflicts and failed imports that need the
  // member (UI restructure §4.2).
  attention: knowledgeAttention,
  // Documents as link targets of other modules (ADR 0016).
  linkTypes: knowledgeLinkTypes,
  // Its GitHub installations in the project's Integrations Center (ADR 0027).
  projectIntegrations: knowledgeGithubIntegrations,
  // The GitHub connection a project's code sources read through.
  integrations: [
    {
      id: "knowledge_github",
      label: { en: "GitHub for Knowledge", de: "GitHub für Wissen" },
      category: "development",
      authType: "oauth_account",
      scopes: ["project"],
      storage: ["project"],
      checkable: false,
      // The same switch knowledgeGithubIntegrations reads.
      available: () => process.env.ORBIT_KNOWLEDGE_WORKSPACE === "true",
      // Its installations are listed to project owners only.
      visibleTo: "owner",
    },
  ],
};
