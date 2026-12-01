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

export const seoContributions: ModuleContributions = {
  available: seoSwitchedOn,
  unavailableCode: "SEO_DISABLED",
  entitlementRequiredCode: "SEO_ENTITLEMENT_REQUIRED",
  routes: seoRoutes,
  connections: { providers: seoConnectionProviders },
  periodic: [googleSearchConsoleOAuthStateCleanup, seoRetentionTask],
  scheduler: seoScheduler,
  jobs: [seoJob],
  tools: [
    ...seoTools,
    ...seoIntelligenceReadTools,
    ...seoIntelligenceOperations.map((operation) => operation.tool),
  ],
  actionTypes: Object.fromEntries(
    seoIntelligenceOperations.map((operation) => [
      operation.actionType,
      operation.action,
    ]),
  ),
  linkTypes: seoLinkTypes,
  agentTemplates: seoAgentTemplates,
  userNotifications: {
    seo_ranking_loss: {
      label: { en: "SEO ranking loss", de: "SEO-Rankingverlust" },
      emailDefault: false,
    },
    seo_critical_audit: {
      label: { en: "Critical SEO finding", de: "Kritischer SEO-Befund" },
      emailDefault: false,
    },
  },
  assistant: { features: () => ["seo"], instructions: () => seoInstructions },
};
