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

import { strategyAnalyticsReadTools, strategyAnalyticsOperations } from "./strategy-analytics-tools.ts";
import { strategyContentActionTypes } from "./strategy-content-cms.ts";
import { strategyContentOperations, strategyContentTools } from "./strategy-content-tools.ts";
import { strategyAutomationJob, strategyScheduler } from "./strategy-automation.ts";
import { strategyAssessmentJob, strategyOperations, strategyReadTools } from "./strategy-tools.ts";
import { strategyMeasureLink } from "./strategy-work.ts";


import { advancedReadTools, advancedResearchOperations } from "./advanced-tools.ts";
import { advancedGeoReadTools, advancedGeoOperations } from "./advanced-geo-tools.ts";

const seoOperations = [
  ...seoIntelligenceOperations,
  ...seoKeywordOperations,
  ...competitiveOperations,
  ...competitiveContentOperations,
  ...strategyAnalyticsOperations,
  ...strategyContentOperations,
  ...strategyOperations,
  ...advancedResearchOperations,
  ...advancedGeoOperations,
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
      const strategy = await strategyScheduler.sweep(tx, scope, at);
      return { queued: existing.queued + tracking.queued + strategy.queued };
    },
    async nextDueAt(tx, scope, at) {
      const due = await Promise.all([
        seoScheduler.nextDueAt(tx, scope, at),
        competitiveScheduler.nextDueAt(tx, scope, at),
        strategyScheduler.nextDueAt(tx, scope, at),
      ]);
      return due.filter((value) => value !== null).sort((a, b) => +a - +b)[0] ?? null;
    },
  },
  jobs: [seoJob, keywordResearchJob, strategyAutomationJob, strategyAssessmentJob],
  tools: [
    ...seoTools,
    ...seoIntelligenceReadTools,
    ...seoKeywordReadTools,
    ...competitiveReadTools,
    ...competitiveContentReadTools,
    ...strategyAnalyticsReadTools,
    ...strategyContentTools,
    ...strategyReadTools,
    ...advancedReadTools,
    ...advancedGeoReadTools,
    ...seoOperations.map((operation) => operation.tool),
  ],
  actionTypes: {
    ...Object.fromEntries(seoOperations.map((operation) => [operation.actionType, operation.action])),
    ...strategyContentActionTypes,
  },
  linkTypes: { ...seoLinkTypes, strategy_measure: strategyMeasureLink },
  agentTemplates: seoAgentTemplates,
  userNotifications: {
    seo_strategy_provider: {
      label: { en: "SEO source connection", de: "SEO-Datenquellenverbindung" }, emailDefault: false,
    },
    seo_strategy_report: {
      label: { en: "SEO strategy report or warning", de: "SEO-Strategiebericht oder Warnung" }, emailDefault: false,
    },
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
