import type { PlatformDeclaration } from "../../../../../packages/module-contracts/src/index.ts";
import { platformPermissions } from "../tenancy/permissions.ts";

/**
 * Entity kinds and tables the Orbit Platform owns (plans/orbit-modularization
 * 04 §2.3). Every other kind and table belongs to exactly one module.
 */
export const platformDeclaration: PlatformDeclaration = {
  entityKinds: [
    { kind: "orbit_tasks", description: "User-private delegated assistant tasks", exported: false },
    {
      kind: "personal_context",
      description: "User-private personal assistant notes in a personal space (ADR 0022)",
      exported: false,
    },
    {
      kind: "chat_run_steps",
      description: "Progress steps of a personal assistant run, in its personal space (ADR 0022)",
      exported: false,
    },
    {
      kind: "assistant_settings",
      description: "The personal assistant's settings in a personal space (ADR 0022)",
      exported: false,
    },
    {
      kind: "notification_preferences",
      description: "User-private delivery preferences in a personal space: quiet hours, digest, briefing (ADR 0023)",
      exported: false,
    },
    {
      kind: "proactive_state",
      description: "Digest and briefing slots of a personal space's scheduler (ADR 0023)",
      exported: false,
    },
    {
      kind: "signal_settings",
      description: "The project's switched-off proactive signals (ADR 0023)",
    },
    { kind: "jobs", description: "Durable jobs dispatched through the outbox" },
    { kind: "exceptions", description: "Open operational exceptions by code" },
    {
      kind: "action_requests",
      description: "Hash-bound approval requests (ADR 0008)",
    },
    { kind: "budget_runs", description: "Reservations grouped per paid run" },
    {
      kind: "ai_spend_policies",
      description: "The project's AI spending authority (ADR 0015)",
    },
    {
      kind: "agent_mandates",
      description: "Owner-granted, bounded agent mandates for internal actions (ADR 0019)",
    },
    {
      kind: "agent_definitions",
      description: "Project agents: draft and active configuration, activation (ADR 0021)",
    },
    {
      kind: "openai_configuration",
      description: "Per-project AI provider keys and routes",
    },
    { kind: "chat_archives", description: "Archived assistant conversations" },
    {
      kind: "workflow_runs",
      description: "Automation workflow runs: status and codes, no payload (ADR 0014)",
      exported: false,
    },
    {
      kind: "connectors",
      description: "Encrypted provider credentials and capability states",
      exported: false,
    },
    {
      kind: "email_messages",
      description: "Outbound e-mail and its delivery state (WP4.7)",
      exported: false,
    },
    {
      kind: "inbound_emails",
      description: "Normalized inbound e-mail; the raw message is a file",
      exported: false,
    },
    {
      kind: "email_inbound_state",
      description: "The last fetched IMAP UID per mailbox",
      exported: false,
    },
    {
      kind: "email_inbound_backlog",
      description: "Unread IMAP UIDs of a webmail mailbox's backlog (ADR 0026)",
      exported: false,
    },
    {
      kind: "agent_failure_notices",
      description: "Day markers of sent agent failure notices (one per agent, code and day)",
      exported: false,
    },
    {
      kind: "telegram_connections",
      description: "The owner's notification bot",
      exported: false,
    },
    {
      kind: "drive_connection",
      description: "Google Drive OAuth connection",
      exported: false,
    },
    { kind: "drive_storage", description: "Google Drive folder layout" },
    {
      kind: "drive_oauth_state",
      description: "Pending Google Drive OAuth state",
      exported: false,
    },
    {
      kind: "public_sessions",
      description:
        "Sessions of public API clients, with hashed tokens (WP4.2b)",
      exported: false,
    },
    {
      kind: "inbound_webhooks",
      description:
        "Signed provider webhooks received through the platform (WP4.2)",
      exported: false,
    },
  ],
  tables: [
    "_prisma_migrations",
    "PricingChangeSet",
    "ErpTransferRun",
    "ErpTransferTemplate",
    "ErpTransferIdentity",
    "user",
    "session",
    "account",
    "verification",
    "twoFactor",
    // OAuth authorization server for MCP clients (Track M, WP-M1): Better
    // Auth's provider tables and Orbit's grants, all in the auth table set.
    "jwks",
    "oauthClient",
    "oauthAccessToken",
    "oauthRefreshToken",
    "oauthConsent",
    "oauthClientAssertion",
    "oauthResource",
    "oauthClientResource",
    "McpGrant",
    "McpGrantEvent",
    // System administration (ADR 0013): invitations and the system audit.
    "Invitation",
    "InvitationProjectGrant",
    "SystemAuditEvent",
    // Central connections, AI profiles and knowledge shares (ADR 0014).
    "Connection",
    "ConnectionSecret",
    "ConnectionGrant",
    "SpendCounter",
    "AiProfile",
    "AiModelPrice",
    "OrganizationAiBudget",
    "OrganizationModule",
    "OrganizationEntitlement",
    "OrganizationSpendCounter",
    "KnowledgeShare",
    "WorkflowBinding",
    "Workspace",
    "WorkspaceMember",
    "Project",
    "DeletedProjectObject",
    "ProjectMember",
    "ProjectMemberModuleRole",
    "PublicClientKey",
    // Project API keys and stored v1 answers (ADR 0029, CH1.1/CH1.2).
    "ApiKey",
    "ApiIdempotencyKey",
    // Outbound webhooks (ADR 0029, CH1.3).
    "WebhookEndpoint",
    "WebhookDelivery",
    "File",
    "FileBlob",
    // Image provenance and AI labels (ADR 0028).
    "ImageProvenance",
    "Notification",
    "NotificationPreference",
    "ProjectCompanyData",
    "ProjectHomeLayout",
    "ProjectListPreference",
    "StudioLayout",
    "StudioLayoutRevision",
    "StudioOrganizationTemplate",
    "StudioProfile",
    "StudioProfileLayoutReference",
    "StudioProfileRevision",
    "ProjectModule",
    "Entity",
    "EntityVersion",
    "Outbox",
    // Object links and domain events (ADR 0016).
    "ObjectLink",
    "DomainEvent",
    "BudgetReservation",
    "AuditEvent",
    "AgentRun",
    "AgentScheduleCursor",
    "AgentScheduleSlot",
    "AgentSpan",
    // Agent work orders (ADR 0021).
    "AgentWorkOrder",
    "ChatConversation",
    "ChatMessage",
    "ChatRun",
    "ChatProposal",
  ],
  permissions: platformPermissions,
};
