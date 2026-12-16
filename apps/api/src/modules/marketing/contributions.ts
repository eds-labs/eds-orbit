import { matomoHistorySource } from "./analytics/history-source.ts";
import { matomoWebsiteAnalytics } from "./analytics/website-provider.ts";
import { marketingSeoEvidenceTool } from "./agents/specialists/analytics-seo-tool.ts";
import { agentImageTool } from "./brand/agent-image-tool.ts";
import {
  canReadImportedMatomoSummary,
  readImportedMatomoSummary,
} from "./analytics/seo-summary.ts";
import { matomoOrganicAnalytics } from "./analytics/seo-organic-outcomes.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { marketingSignalNotifications, marketingSignals } from "./signals.ts";
import { marketingConfigurationSection } from "./brand/configuration-section.ts";
import { marketingMcpTools, marketingMcpActions } from "./mcp-tools.ts";
import { policyAdminActionTypes, policyAdminTools } from "./policy/policy-admin.ts";
import {
  integrationAdminActionTypes,
  integrationAdminTools,
} from "./publishing/integrations-admin.ts";
import { readinessAdminTools } from "./readiness/readiness-admin.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { marketingLinkTypes } from "./links.ts";
import { chatTools } from "./tools/index.ts";
import { marketingActionTypes } from "./action-types.ts";
import { marketingJobs } from "./jobs.ts";
import { marketingScheduler } from "./scheduler.ts";
import { marketingHooks } from "./hooks.ts";
import { marketingRetention } from "./retention.ts";
import { marketingPeriodicTasks } from "./periodic.ts";
import { marketingActions } from "./actions.ts";
import { marketingActionPermissions } from "./permissions.ts";
import { marketingRoutes } from "./routes.ts";
import { readiness } from "./readiness/readiness.ts";
import { marketingAssistant } from "./assistant/prompt.ts";
import { marketingConversationSections } from "./assistant/conversation.ts";
import { assignedPostizChannels } from "./publishing/postiz-assignment.ts";
import { data } from "../../shared.ts";
import { connectionsOf } from "../../platform/connections/connections.ts";
import { registerAgentSpecialists } from "./agents/specialists/index.ts";
import { agentsEnabled } from "./agents/assignments.ts";
import { assignmentListings } from "./agents/assignment-overview.ts";
import { stopCallback } from "./agents/telegram-stop.ts";
import { marketingNotifications } from "./agents/notification-messages.ts";
import { marketingConnections } from "./publishing/connection-providers.ts";
import { invalidateMarketingForKnowledge } from "./pipeline/knowledge-impact.ts";
import { slackWebhook } from "./publishing/slack.ts";
import { releaseGateDependents } from "./publishing/released-post-watch.ts";
import { marketingAttention, marketingAttentionStatus } from "./attention.ts";

/**
 * What the marketing module plugs into the platform (WP1.6). Transitional:
 * the contributed code still lives in the flat api modules until WP2.1.
 */
export const marketingContributions: ModuleContributions = {
  analyticsHistorySources: { matomo: matomoHistorySource },
  websiteAnalytics: { matomo: matomoWebsiteAnalytics },
  analyticsSummaries: { matomo: { read: readImportedMatomoSummary, canRead: canReadImportedMatomoSummary } },
  organicAnalytics: { matomo: matomoOrganicAnalytics },
  // Switchable for the whole installation (ADR 0015, E-7); on by default.
  available: () => loadConfig().ORBIT_MARKETING !== "false",
  // Every assistant tool Orbit has today, in the order the chat offered them.
  // Then the MCP tools, and the project administration over MCP
  // (docs/MCP_PROJECT_ADMINISTRATION.md).
  tools: [
    ...chatTools,
    ...marketingMcpTools,
    agentImageTool,
    marketingSeoEvidenceTool,
    ...policyAdminTools,
    ...integrationAdminTools,
    ...readinessAdminTools,
  ],
  actionTypes: {
    ...marketingActionTypes,
    ...marketingMcpActions,
    ...policyAdminActionTypes,
    ...integrationAdminActionTypes,
  },
  jobs: marketingJobs,
  scheduler: marketingScheduler,
  hooks: marketingHooks,
  retention: marketingRetention,
  periodic: marketingPeriodicTasks,
  actions: marketingActions,
  actionPermissions: marketingActionPermissions,
  routes: marketingRoutes,
  readiness,
  assistant: marketingAssistant,
  conversationSections: marketingConversationSections,
  // Postiz channels by id, for the owner's decisions on action requests.
  channelDirectory: async (tx, scope) =>
    (await connectionsOf(tx, scope, "postiz")).flatMap((row) =>
      assignedPostizChannels(data(row)),
    ),
  // The owner's bot runs with Orbit Agents; its previews carry Stop (WP2.5a).
  telegram: { enabled: agentsEnabled, callbacks: { stop: stopCallback } },
  // Previews, notices and the daily report the bot sends (WP2.5b).
  notifications: marketingNotifications,
  // Assignment exceptions join the proactive feed as a mapping only (ADR 0023).
  userNotifications: marketingSignalNotifications,
  signals: marketingSignals,
  // Postiz, Matomo and Slack connections and their checks (WP2.5c).
  connections: marketingConnections,
  // The Marketing profile in the project configuration (MCP and Orbit).
  configurationSections: { marketing: marketingConfigurationSection },
  // Slack interactions through the platform's hooks route as well (WP4.2).
  webhooks: { slack: slackWebhook },
  // Content, approvals, publications, insights and jobs on revoked or
  // changed knowledge (WP3.1).
  knowledgeImpact: invalidateMarketingForKnowledge,
  // Released posts a corpus change would block, for the knowledge warning.
  releaseGateDependents,
  // Drafts, content, exceptions, paused posts and failed runs that need the
  // member (UI restructure §4.1).
  attention: marketingAttention,
  // The active policy's mode in the attention response's status.
  attentionStatus: marketingAttentionStatus,
  // The model specialists and executor steps of the `agent` queue.
  onWorkerStart: registerAgentSpecialists,
  // Assignments in the platform's agent overview, read only (WP1.9).
  agentListings: (tx, scope) => assignmentListings(tx, scope),
  publicViews: {
    // Asset bytes never leave the server through the collection API.
    assets: (row) => {
      const { base64, ...safe } = data(row);
      return {
        ...row,
        data: {
          ...safe,
          hasContent: typeof base64 === "string" && base64.length > 0,
        },
      };
    },
  },
  // Campaigns and assignments as link targets of other modules (ADR 0016).
  linkTypes: marketingLinkTypes,
};
