import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { seoSwitchedOn } from "./gate.ts";
import {
  googleSearchConsoleOAuthStateCleanup,
  seoConnectionProviders,
} from "./provider/index.ts";
import { seoRoutes } from "./routes.ts";
import { seoInstructions, seoTools } from "./tools.ts";

import { seoJob } from "./intelligence-jobs.ts";
import { seoRetentionTask, seoScheduler } from "./intelligence-queue.ts";
import {
  seoAgentTemplates,
  seoIntelligenceOperations,
  seoIntelligenceReadTools,
} from "./intelligence-tools.ts";
import { seoLinkTypes } from "./content-proposals.ts";
import {
  competitiveOperations,
  competitiveReadTools,
} from "./competitive-tools.ts";
import {
  competitiveContentOperations,
  competitiveContentReadTools,
} from "./competitive-content-tools.ts";
import { competitiveScheduler } from "./competitive-research.ts";
import {
  keywordResearchJob,
  keywordRetentionTask,
} from "./keyword-research.ts";
import { seoKeywordOperations, seoKeywordReadTools } from "./keyword-tools.ts";

const seoOperations = [
  ...seoIntelligenceOperations,
  ...seoKeywordOperations,
  ...competitiveOperations,
  ...competitiveContentOperations,
];

export const seoContributions: ModuleContributions = {
  available: seoSwitchedOn,
  unavailableCode: "SEO_DISABLED",
  entitlementRequiredCode: "SEO_ENTITLEMENT_REQUIRED",
  routes: seoRoutes,
  connections: { providers: seoConnectionProviders },
  periodic: [
    googleSearchConsoleOAuthStateCleanup,
    seoRetentionTask,
    keywordRetentionTask,
  ],
  scheduler: {
    async sweep(tx, scope, at) {
      const existing = await seoScheduler.sweep(tx, scope, at);
      const tracking = await competitiveScheduler.sweep(tx, scope, at);
      return { queued: existing.queued + tracking.queued };
    },
    async nextDueAt(tx, scope, at) {
      const [existing, tracking] = await Promise.all([
        seoScheduler.nextDueAt(tx, scope, at),
        competitiveScheduler.nextDueAt(tx, scope, at),
      ]);
      if (!existing || !tracking) return existing ?? tracking;
      return existing < tracking ? existing : tracking;
    },
  },
  jobs: [seoJob, keywordResearchJob],
  tools: [
    ...seoTools,
    ...seoIntelligenceReadTools,
    ...seoKeywordReadTools,
    ...competitiveReadTools,
    ...competitiveContentReadTools,
    ...seoOperations.map((operation) => operation.tool),
  ],
  actionTypes: Object.fromEntries(
    seoOperations.map((operation) => [operation.actionType, operation.action]),
  ),
  linkTypes: seoLinkTypes,
  agentTemplates: seoAgentTemplates,
  userNotifications: {
    seo_keyword_budget_limit: {
      label: { en: "SEO keyword budget limit", de: "SEO-Keyword-Budgetlimit" },
      emailDefault: false,
    },
    seo_ranking_loss: {
      label: { en: "SEO ranking loss", de: "SEO-Rankingverlust" },
      emailDefault: false,
    },
    seo_ranking_gain: {
      label: { en: "SEO ranking gain", de: "SEO-Rankinggewinn" },
      emailDefault: false,
    },
    seo_critical_audit: {
      label: { en: "Critical SEO finding", de: "Kritischer SEO-Befund" },
      emailDefault: false,
    },
  },
  assistant: { features: () => ["seo"], instructions: () => seoInstructions },
};
