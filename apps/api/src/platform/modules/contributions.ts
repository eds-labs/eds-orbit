import type { ArticleTablePurchasePrices, ArticleTableSalesPrices } from "./article-table-pricing.ts";
import type { AnalyticsHistorySource } from "../analytics/history-source.ts";
import type { WebsiteAnalyticsProvider } from "../analytics/providers.ts";
import { registerBusinessPartnerExtensions, type BusinessPartnerExtension } from "./business-partner-extension.ts";
import { registerCustomerObjectProviders, type CustomerObjectProvider } from "./customer-objects.ts";
import { moduleDefinition } from "../../../../../packages/module-contracts/src/catalog.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { TeamSource } from "../analytics/team-report.ts";
import type { ZodObject } from "zod";
import type { AnalyticsSummaryContribution, OrganicAnalyticsContribution } from "../analytics/summary.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { CommerceSalesOrderImport, CommerceSalesOrderReviewInput } from "../../../../../packages/schemas/src/sales-commerce-order-import.ts";
import type { OrderReviewPaymentEvidence, OrderReviewSource } from "../../../../../packages/schemas/src/sales-order-review.ts";
import type { WorkMilestoneBillingAcceptance } from "../../../../../packages/schemas/src/work-milestone-billing.ts";
import type { SalesAdvanceRequestRef } from "../../../../../packages/schemas/src/sales-order-advance.ts";
import type { SalesRepresentativeReference } from "../../../../../packages/schemas/src/sales-record.ts";
import type {
  RepresentativeEventReceiptView,
  RepresentativeOrderEvent,
  RepresentativeReleaseAssignment,
} from "../../../../../packages/schemas/src/representatives.ts";
import type { RecallTrace } from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { FetchLike } from "../../../../../packages/connectors/src/index.ts";
import type { UserNotificationKind } from "../notifications/members.ts";
import type { ValidatedRegistry } from "../../../../../packages/module-contracts/src/index.ts";
import type { ImpactHandler } from "../../../../../packages/knowledge/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import {
  mcpExposureProblem,
  type OrbitTool,
} from "../../modules/agents/tools/registry.ts";
import type { ActionDefinition } from "../../modules/action-requests.ts";
import type {
  JobDef,
  PeriodicTask,
  SchedulerContribution,
} from "../jobs/types.ts";
import type {
  ChannelDirectory,
  ProjectHooks,
  ReadinessProvider,
  RetentionContribution,
} from "../governance/types.ts";
import type { ActionHandler } from "../http/actions.ts";
import type { AgentTemplate } from "../agents/definitions/templates.ts";
import type { AgentListingsContribution } from "../agents/managed.ts";
import type { RoutesContribution } from "../http/routes.ts";
import type {
  AssistantContribution,
  ConversationSections,
} from "../assistant/types.ts";
import type {
  TelegramCallback,
  TelegramContribution,
} from "../connections/types.ts";
import type {
  ConnectionProvider,
  ConnectionsContribution,
} from "../connections/connections.ts";
import {
  INTEGRATION_AUTH_TYPES,
  INTEGRATION_CATEGORIES,
  type IntegrationDescriptor,
  type ProjectIntegrationsContribution,
} from "../connections/integrations.ts";
import type { NotificationContribution } from "../notifications/types.ts";
import type {
  AssistantOverviewContribution,
  AttentionContribution,
  AttentionStatusContribution,
} from "../attention/types.ts";
import type {
  ConfigurationContribution,
  ConfigurationSection,
} from "../configuration/types.ts";
import type { LinkTypeDef } from "../links/types.ts";
import type { HandoffTarget } from "../handoffs/types.ts";
import type { EmailImportTarget } from "../email/import-contract.ts";
import type { EmailSourceAttachmentResolver } from "../email/source-attachment.ts";
import type {
  EventSubscription,
  EventsContribution,
  TriggerableEventDeclaration,
} from "../events/types.ts";
import { EVENT_TYPE } from "../../../../../packages/module-contracts/src/index.ts";
import type { SignalDefinition } from "../signals/types.ts";

/** One API key scope a module offers (ADR 0029, CH1.1). */
export type CommerceResourceQuery = {
  channelId?: string;
  capability: "pricing.read" | "media.read";
  resourceId?: string;
  articleId?: string;
  listingId?: string;
};
export type CommerceMediaSelection = { assignmentId: string; versionId: string };
type CommercePricingQuery = { channelId?: string | undefined; on: string; currency: string };
export type CommercePricingAccess = {
  lists(tx: DbTx, principal: import("../api-keys/keys.ts").ApiPrincipal, query: CommercePricingQuery): Promise<{
    context: string; items: import("../../../../../packages/schemas/src/sales-pricing.ts").SalesPriceListRevision[];
  }>;
  quote(tx: DbTx, principal: import("../api-keys/keys.ts").ApiPrincipal, input: CommercePricingQuery & {
    articleId: string; listId?: string | undefined; quantity: string; unit?: string | undefined;
  }): Promise<import("../../../../../packages/schemas/src/commerce-pricing.ts").CommerceReleasedPrice | null>;
};


export type ApiScopeDef = {
  /** `<module id>:<capability>`, e.g. `cms:delivery.read`. */
  key: string;
  description: { en: string; de: string };
  /** Writes need an explicit owner choice when creating a key. */
  access: "read" | "write";
};

/** One outbound webhook event type a module sends (CH1.3). */
export type WebhookEventDef = {
  /** `<module id>.<event>`, e.g. `cms.entry.published`. */
  type: string;
  description: { en: string; de: string };
};

/**
 * What a module plugs into the platform's registries (WP1.6). The platform
 * never imports a module; the composition roots (API, worker, test setup)
 * register every module's contributions once at startup.
 */
export type RepresentativeNativeSource =
  | { kind: "invoice_issued" | "invoice_corrected"; sourceId: string }
  | {
      kind: "payment_recorded";
      allocations: readonly { id: string; invoiceId: string }[];
    };

export type CommerceChannelActor =
  | { kind: "member"; scope: import("../../../../../packages/schemas/src/index.ts").Scope }
  | { kind: "machine"; principal: import("../api-keys/keys.ts").ApiPrincipal };

export type CommerceCredentialAccess = {
  authorize(tx: DbTx, principal: import("../api-keys/keys.ts").ApiPrincipal): Promise<void>;
  revoke(tx: DbTx, scope: Scope, keyId: string): Promise<void>;
};

export type ModuleContributions = {
  /** Owners project only the permitted amounts for an existing Inventory page. */
  articleTableSalesPrices?: ArticleTableSalesPrices;
  articleTablePurchasePrices?: ArticleTablePurchasePrices;
  /** Work owns current commercial acceptance and its visibility. */
  workMilestoneBilling?: {
    read(
      tx: DbTx, scope: Scope, milestoneId: string, options?: { lock?: true },
    ): Promise<WorkMilestoneBillingAcceptance>;
    list(tx: DbTx, scope: Scope, orderId: string): Promise<WorkMilestoneBillingAcceptance[]>;
  };
  /** Sales checks a proposed order reference for the commercial Work approval. */
  salesMilestoneOrderReference?: (tx: DbTx, scope: Scope, orderId: string) => Promise<void>;
  /** Commerce resolves actual channel identities and visibility in the requesting project. */
  commerceSalesChannels?: (
    tx: DbTx,
    scope: Scope,
    channelIds: readonly string[],
    actor?: CommerceChannelActor,
  ) => Promise<ReadonlySet<string>>;
  /** Authorized source rows for an existing Sales history or exact native order read. */
  commercePartnerOrderSource?: (
    tx: DbTx,
    scope: Scope,
    target: { partnerId: string } | { orderId: string },
  ) => Promise<Prisma.Sql | null>;
  commerceCredentialAccess?: CommerceCredentialAccess;
  commercePricingAccess?: CommercePricingAccess;
  commerceResourceAccess?: (
    tx: DbTx,
    principal: import("../api-keys/keys.ts").ApiPrincipal,
    query: CommerceResourceQuery,
  ) => Promise<CommerceMediaSelection | undefined>;
  /** The Commerce owner checks module activation, entitlement and the
   * project, actor, shop, channel and exact approved mappings. Read only. */
  commerceSalesOrderImport?: (
    tx: DbTx,
    scope: Scope,
    order: CommerceSalesOrderImport,
  ) => Promise<{
    autoRelease: boolean;
    inventoryAuthority: "orbit" | "external";
  } | null>;
  /** Commerce proves source ownership independently of unresolved local mappings.
   * Payment evidence is resolved by the connector from current trusted state. */
  commerceSalesOrderReviewSource?: (
    tx: DbTx,
    scope: Scope,
    order: CommerceSalesOrderReviewInput,
  ) => Promise<{
    source: OrderReviewSource;
    autoRelease: boolean;
    inventoryAuthority: "orbit" | "external";
    mappingsApproved: boolean;
    resolvedDraft?: CommerceSalesOrderImport["draft"];
    paymentEvidence?: OrderReviewPaymentEvidence;
  } | null>;
  salesAdvanceRequest?: (
    tx: DbTx, scope: Scope, requestId: string,
  ) => Promise<SalesAdvanceRequestRef | null>;
  financeAdvanceBalance?: (
    tx: DbTx, scope: Scope, request: SalesAdvanceRequestRef,
  ) => Promise<{ effectiveMicros: bigint; availableMicros: bigint } | null>;
  productRecallTask?: (tx: DbTx, scope: Scope, originPath: string) => Promise<{ id: string }>;
  productRecallTrace?: (tx: DbTx, scope: Scope, articleIds: string[]) => Promise<RecallTrace>;
  businessPartnerExtension?: BusinessPartnerExtension;
  customerObjects?: readonly CustomerObjectProvider[];
  /** AP07 owns effective assignment and native event receipts. */
  representatives?: {
    projectFrozenReference(scope: Scope, snapshot: unknown): Promise<SalesRepresentativeReference | undefined>;
    resolveAssignmentForRelease(
      tx: DbTx, scope: Scope, customerId: string, at?: Date,
    ): Promise<RepresentativeReleaseAssignment>;
    acceptRepresentativeEvent(
      tx: DbTx, scope: Scope, event: RepresentativeOrderEvent,
    ): Promise<RepresentativeEventReceiptView>;
    acceptRepresentativeNativeEvents(
      tx: DbTx, scope: Scope, source: RepresentativeNativeSource,
    ): Promise<void>;
  };
  /** Native Sales finds order attribution for persisted commercial operations. */
  representativeEventOrders?: (
    tx: DbTx, scope: Scope, source: RepresentativeNativeSource,
  ) => Promise<readonly RepresentativeOrderEvent[]>;
  /** Native Sales verifies the order and issued or corrected invoice. */
  representativeInvoiceSource?: (
    tx: DbTx, scope: Scope, event: RepresentativeOrderEvent,
  ) => Promise<{
    customerId: string;
    releasedAt: Date;
    financeInvoiceId: string | null;
    frozenAssignmentRevisionId?: string;
  }>;
  /** Native Finance verifies its payment allocation for the issued invoice. */
  representativePaymentSource?: (
    tx: DbTx, scope: Scope, allocationId: string, invoiceId: string,
  ) => Promise<void>;
  /** Identifies an ordered product and its frozen component identities after commercial read authorization. */
  orderProductReference?: (tx: DbTx, scope: Scope, lineId: string) => Promise<{
    articleId: string | null;
    set: { versionId: string; version: number; componentIds: string[] } | null;
  }>;
  /** Checks for an open Purchasing commitment before Inventory enables tracking. */
  hasOpenStockPurchaseCommitment?: (tx: DbTx, scope: Scope, articleId: string) => Promise<boolean>;
  /** Owner-limited facts for the Inventory planning workspace. */
  validateShippingClass?: (tx: DbTx, scope: Scope, classId: string) => Promise<void>;
  inventoryPlanningPurchasing?: {
    inbound(tx: DbTx, scope: Scope, target: { articleId: string; warehouseId: string }):
      Promise<{ normal: number; replacement: number; undated: number; unassigned: number } | null>;
    draftPending(tx: DbTx, scope: Scope, draftId: string): Promise<boolean | null>;
  };
  inventoryPlanningSales?: (
    tx: DbTx, scope: Scope, target: { articleId: string; warehouseId: string; from: Date; until: Date },
  ) => Promise<{ unreserved: number; sold: number; returned: number } | null>;
  /** Allocate a positive, already recorded Inventory receipt inside its project transaction. */
  salesReceiptAllocation?: (
    tx: DbTx,
    scope: Scope,
    receipts: readonly { movementId: string; stockItemId: string; quantity: number }[],
  ) => Promise<void>;
  /** Wake eligible reviews for verified receipt positions. Never books stock in the receipt transaction. */
  salesOrderReviewReceipts?: (
    tx: DbTx,
    scope: Scope,
    receipts: readonly { movementId: string; stockItemId: string; quantity: number }[],
  ) => Promise<void>;
  /** Availability of a scoped native cost input. Contains no prices or valuation. */
  inventoryValuationReceiptEvidence?: (
    tx: DbTx, scope: Scope, articleId: string,
  ) => Promise<"available" | "missing" | "unavailable">;
  /** Resolves a Purchasing-owned receipt line for the Inventory stock writer. */
  purchaseReceiptOrigin?: (
    tx: DbTx,
    scope: Scope,
    lineId: string,
  ) => Promise<{
    orderId: string;
    receiptId: string;
    articleId: string;
    stockPositionId: string;
    stockQuantity: number;
    baseUnitCode: string;
    country: string;
  }>;
  /** Resolves a persisted, separately approved supplier replacement receipt. */
  purchaseReplacementReceiptOrigin?: ModuleContributions["purchaseReceiptOrigin"];
  /** Resolves a Purchasing-owned return line and the original receipt it withdraws. */
  supplierReturnOrigin?: (
    tx: DbTx,
    scope: Scope,
    lineId: string,
  ) => Promise<{
    orderId: string;
    returnId: string;
    receiptId: string;
    sourceReceiptLineId: string;
    sourceStockQuantity: number;
    articleId: string;
    stockPositionId: string;
    stockQuantity: number;
    baseUnitCode: string;
    destinationCountry: string;
  }>;
  /** Optional privacy-preserving attendance reconciliation; never writes attendance. */
  timeAvailability?: (tx: DbTx, scope: Scope, input: { userId: string; startsAt: string; endsAt: string }) => Promise<{ availableMinutes: number | null }>;

  releasedDocumentReference?: (tx: DbTx, scope: Scope, id: string, number: number) => Promise<{ documentId: string; number: number; sha256: string }>;
  teamSource?: TeamSource;
  /** Optional, permission-checked read of imported analytics; no provider writes. */
  analyticsSummaries?: Readonly<Record<string, AnalyticsSummaryContribution>>;
  websiteAnalytics?: Readonly<Record<string, WebsiteAnalyticsProvider>>;
  analyticsHistorySources?: Readonly<Record<string, AnalyticsHistorySource>>;
  /** Optional organic reports and conversion goals backed by an authorized source. */
  organicAnalytics?: Readonly<Record<string, OrganicAnalyticsContribution>>;
  /** Assistant tools, in the order they are offered. */
  tools?: readonly OrbitTool[];
  /** Action request types (ADR 0008), keyed by type name. */
  actionTypes?: Readonly<Record<string, ActionDefinition<any>>>;
  /** Worker queue classes. */
  jobs?: readonly JobDef[];
  /** The module's part of the per-project sweep. */
  scheduler?: SchedulerContribution;
  /** Client projections of the module's entity kinds (secrets stripped). */
  publicViews?: Readonly<Record<string, (row: any) => any>>;
  /** Steps of a project pause and resume (WP1.8). */
  hooks?: ProjectHooks;
  /** The module's part of the retention action (WP1.8). */
  retention?: RetentionContribution;
  /** Per-project work the worker runs after dispatching jobs (WP2.1). */
  periodic?: readonly PeriodicTask[];
  /** Called once when the worker starts, after registration (WP2.1). */
  onWorkerStart?: () => void;
  /** Handlers of POST /api/projects/:id/actions/:name, by name (WP2.1f). */
  actions?: Readonly<Record<string, ActionHandler>>;
  /** HTTP routes at their existing absolute paths (WP2.1f). */
  routes?: RoutesContribution;
  /** Starting points for configured agents (ADR 0021), with guard rules users cannot remove. */
  agentTemplates?: readonly AgentTemplate[];
  /** Read-only listings of agents the module manages itself, for the agent overview (WP1.9). */
  agentListings?: AgentListingsContribution;
  /** The project's go-live readiness; at most one module provides it (WP2.1f). */
  readiness?: ReadinessProvider;
  /** Channels the module manages, by id, for display (WP2.1f). */
  channelDirectory?: ChannelDirectory;
  /** Prompt fragments, tool features and proposal checks (WP2.2). */
  assistant?: AssistantContribution;
  /** Fields a conversation read adds for the module (WP2.2). */
  conversationSections?: ConversationSections;
  /** Button callbacks of the owner's Telegram bot and its switch (WP2.5a). */
  telegram?: TelegramContribution;
  /** Notification kinds for the owner's bot and their rendering (WP2.5b). */
  notifications?: NotificationContribution;
  /** Connection providers: form fields, normalization, check (WP2.5c). */
  connections?: ConnectionsContribution;
  /** Integrations outside the provider registry, for the Integrations Center. */
  integrations?: readonly IntegrationDescriptor[];
  /** The module's project-level integration records, for the Integrations Center. */
  projectIntegrations?: ProjectIntegrationsContribution;
  /** Sections of the project configuration the module owns, by id. */
  configurationSections?: ConfigurationContribution;
  /**
   * Invalidates the module's records that depend on changed knowledge, in the
   * engine's transaction (WP3.1). Runs regardless of module activation.
   */
  knowledgeImpact?: ImpactHandler;
  /**
   * The module's released, pending records whose publication depends on the
   * live index evaluation, read before a corpus change warns about them
   * (released-post watch, C). Read-only; called only while the module is
   * enabled for the project, with the caller's scope.
   */
  releaseGateDependents?: (
    tx: DbTx,
    scope: Scope,
  ) => Promise<ReleaseGateDependent[]>;
  /**
   * The permission each of the module's actions needs, by action name
   * (WP4.1); an action without one needs the writer level.
   */
  actionPermissions?: Readonly<Record<string, PermissionDef>>;
  /**
   * Signed provider webhooks the module receives through the platform's
   * POST /api/hooks/:provider/... route (WP4.2), by provider name.
   */
  webhooks?: Readonly<Record<string, WebhookProvider>>;
  /**
   * The module's public API for browsers on a key's allowed origins (WP4.2b),
   * mounted at /api/public/<module>/:publicKey<path>; every call carries a
   * public session's bearer token.
   */
  publicRoutes?: readonly PublicRoute[];
  /**
   * How the module refers to the project's public keys (F-5): the keys list
   * names the user of a key, and a revocation lets the module drop its
   * reference in the same project transaction. Information only: a
   * revocation is never refused.
   */
  publicKeyUse?: PublicKeyUse;
  /**
   * Scopes a project API key may carry for the module's versioned /api/v1
   * routes (ADR 0029, CH1.1), named `<module>:<capability>`. Only scopes a
   * module registers can be granted, and only while the module is available.
   */
  apiScopes?: readonly ApiScopeDef[];
  /**
   * Event types the module sends to outbound webhook endpoints (ADR 0029,
   * CH1.3), named `<module>.<event>`; endpoints subscribe to these only.
   */
  webhookEvents?: readonly WebhookEventDef[];
  /**
   * Inbound e-mail of the project's mailbox (WP4.7): the platform stores
   * each message as `inbound_emails` and enqueues this queue class with the
   * row's id. Bounces are the platform's and never handed over.
   * `mailboxUse` tells the platform whether the module still uses a mailbox
   * (a removal is refused then) and lets go of the uses that do not block,
   * right before the mailbox is removed. With `ownedOnly` the module gets
   * only the mail of mailboxes it owns (platform/email/ownership.ts), never
   * the broadcast of unowned ones. Without `queueClass` the module takes no
   * mail and only follows a mailbox's removal (ADR 0026).
   */
  emailInbound?: {
    /** Enqueue only when this module explicitly receives mail from the connection. */
    configuredMailboxesOnly?: boolean;
    queueClass?: string;
    mailboxUse?: MailboxUse;
    ownedOnly?: boolean;
  };
  /**
   * Takeovers of a single mailbox message the module offers (ADR 0026), by
   * local name; the full key is "<module>.<name>".
   */
  emailImport?: Readonly<Record<string, EmailImportTarget>>;
  /** Resolves an authorized retained PDF for one outbound delivery attempt. */
  emailSourceAttachment?: EmailSourceAttachmentResolver;
  /**
   * Member notification kinds the module sends with `notifyMembers`
   * (WP4.7), by kind name, unique across modules.
   */
  userNotifications?: Readonly<Record<string, UserNotificationKind>>;
  /**
   * The module's platform files (platform/files/). With `privateToModule`
   * they are reachable only through the module's own routes: the platform
   * file routes answer 404 for them, so the module's own checks (such as
   * finance's sensitive permissions) are never bypassed. For files exposed
   * through platform routes, readPermission overrides the project read rule.
   */
  files?: { privateToModule?: boolean; readPermission?: PermissionDef };
  /**
   * False while the module is switched off for the whole installation, such
   * as support without ORBIT_SUPPORT (WP5.1): projects neither see it in the
   * module list nor can enable it. Absent: always available.
   */
  available?: () => boolean;
  /**
   * The HTTP error code when the module is unavailable for the installation.
   * Defaults to MODULE_DISABLED with status 404.
   */
  unavailableCode?: string;
  /** Established module HTTP denial code while activation is off in the project. */
  projectDisabledCode?: string;
  /** Established module HTTP denial code; service/worker enforcement stays canonical. */
  entitlementRequiredCode?: string;
  /**
   * What needs the member's attention in the module (UI restructure §4.1),
   * read for GET /api/projects/:id/attention with the member's role in the
   * module. Called only while the module is enabled and visible to them.
   */
  attention?: AttentionContribution;
  /**
   * The module's part of the attention response's `status`, such as the
   * marketing mode; read under the same conditions as `attention`.
   */
  attentionStatus?: AttentionStatusContribution;
  /**
   * The module's part of the personal assistant's `my_overview` (ADR 0022):
   * read under the same conditions as `attention`.
   */
  assistantOverview?: AssistantOverviewContribution;
  /**
   * Objects of the module others may link to (ADR 0016), by local type; the
   * full type is "<module>.<local type>".
   */
  linkTypes?: Readonly<Record<string, LinkTypeDef>>;
  /** Domain events the module publishes and subscribes to (ADR 0016). */
  events?: EventsContribution;
  /**
   * Work the module takes over from a task (ADR 0017 P-3), by local name;
   * the full key is "<module>.<name>".
   */
  handoffs?: Readonly<Record<string, HandoffTarget>>;
  /**
   * Proactive signals (ADR 0023): deterministic detectors on domain events
   * or the periodic pass, and mappings of existing notification kinds.
   */
  signals?: readonly SignalDefinition[];
  /**
   * Results a module accepts in the signed callback of an automation run
   * (ADR 0017, WP2.9), by the run's event; the event must start with the
   * module's own prefix or be a contract event the module owns.
   */
  automationResults?: Readonly<Record<string, AutomationResultHandler>>;
};

/**
 * A released record the live index gate would block: a name to show (never
 * its text), its slot (ISO) with the project's time zone, and channel names.
 */
export type ReleaseGateDependent = {
  id: string;
  title: string;
  slotAt: string;
  timeZone: string;
  channels: string[];
};

/** A strictly validated result of an automation callback and what it updates. */
export type AutomationResultHandler = {
  schema: ZodObject;
  /** Runs in the callback's transaction; the run's status is the callback's. */
  handle(
    tx: DbTx,
    scope: Scope,
    run: { id: string; status: "running" | "completed" | "failed" },
    result: unknown,
  ): Promise<void>;
};

/** How a module uses the project's mailboxes (several mailboxes per project). */
export type MailboxUse = {
  /** How many live uses block removing the mailbox. */
  inUse: (tx: DbTx, scope: Scope, connectionId: string) => Promise<number>;
  /** Drops the remaining (non-blocking) uses, in the removal's transaction. */
  release: (tx: DbTx, scope: Scope, connectionId: string) => Promise<void>;
  /**
   * Whether the module would act on mail arriving at this mailbox. Consulted
   * only for mailboxes opened for webmail (ADR 0026), which are not stored
   * when no module would; absent counts as true.
   */
  receivesMail?: (
    tx: DbTx,
    scope: Scope,
    connectionId: string,
  ) => Promise<boolean>;
};

/** How a module refers to a project's public keys (F-5). */
export type PublicKeyUse = {
  /** Who uses this key in the project, as a name to show; null when nobody does. Never a secret. */
  usedBy(
    tx: DbTx,
    scope: Scope,
    keyId: string,
  ): Promise<{ label: string } | null>;
  /**
   * Drops the module's reference to the key, inside the caller's project
   * transaction. Idempotent. A release that throws aborts the revocation,
   * whatever it throws.
   */
  release(tx: DbTx, scope: Scope, keyId: string): Promise<void>;
};

/** What a public route's handler receives (WP4.2b). */
export type PublicRouteContext = {
  /** The project, as the public client sees it: role viewer, no member. */
  scope: Scope;
  session: { id: string; keyId: string };
  body: unknown;
  query: Readonly<Record<string, string>>;
};

/** One route of a module's public API (WP4.2b). */
export type PublicRoute = {
  method: "GET" | "POST";
  /** Below the key, such as "/requests"; lowercase segments only. */
  path: string;
  /**
   * A GET route may stream instead (WP5.4): `stream` authorizes and returns
   * the event stream's project, name and replay; the platform serves it
   * with the key's CORS answer and Last-Event-ID resume.
   */
  handler(ctx: PublicRouteContext): Promise<unknown>;
  stream?(ctx: PublicRouteContext): Promise<{
    projectId: string;
    stream: string;
    replay(after: number | null): Promise<{
      events: Array<{ id: number; event: string; data: unknown }>;
      done: boolean;
    }>;
  }>;
};

/**
 * A provider whose webhooks reach the platform's route (WP4.2): either
 * stored and queued (`SignedWebhookProvider`) or answered within the request
 * (`DirectWebhookProvider`).
 */
export type WebhookProvider = SignedWebhookProvider | DirectWebhookProvider;

/** A provider whose signed webhooks a module processes in its worker job. */
export type SignedWebhookProvider = {
  direct?: undefined;
  /** The connection provider whose connection holds the signing secret. */
  connectionProvider: string;
  /** True when the signature over the raw body is valid for the credential. */
  verify(input: {
    rawBody: string;
    headers: Readonly<Record<string, string | undefined>>;
    credential: string;
    now: Date;
  }): boolean;
  /**
   * The provider's id of the message, for idempotency; null rejects it. It
   * must be covered by the signature `verify` checks (a field of the signed
   * body, or a header the signature includes); otherwise a captured delivery
   * replays under a new id. A provider that signs a timestamp should also
   * reject old ones in `verify`.
   */
  messageId(input: {
    body: unknown;
    headers: Readonly<Record<string, string | undefined>>;
  }): string | null;
  /** The worker queue class that processes the stored message. */
  queueClass: string;
};

/**
 * A provider that must answer within the request, such as Slack's
 * interactions and the owner's Telegram bot (WP4.2 follow-up). The platform
 * owns the path, flag, size, media type and rate limit; the provider checks
 * its own secret against its own connection and answers. It never sees a
 * session or cookie.
 */
export type DirectWebhookProvider = {
  direct: true;
  /** Accepted bodies: JSON and/or form-encoded. */
  bodies: readonly ("json" | "form")[];
  handle(input: {
    workspaceId: string;
    projectId: string;
    connectionId: string;
    /** The body exactly as received. */
    rawBody: string;
    headers: Readonly<Record<string, string | undefined>>;
    /** For the provider calls of the answer; tests replace it. */
    fetch?: FetchLike;
  }): Promise<{
    status: 200 | 400 | 401 | 403 | 404 | 409;
    /** The error code of a refusal; a default per status otherwise. */
    code?: string;
    body?: unknown;
  }>;
};

// A callback_data prefix: short, so signed data stays within 64 bytes.
const CALLBACK_PREFIX = /^[a-z]{1,16}$/;
// An integration descriptor id, which is also its catalog id.
const INTEGRATION_ID = /^[a-z][a-z0-9_.]{1,63}$/;
// A notification kind, as the job key `notify:<kind>:<ref>` carries it.
const NOTIFY_KIND = /^[a-z_]{1,40}$/;

type RegisteredNotification = Omit<NotificationContribution, "kinds"> & {
  owner: string;
};

type Registered = {
  registry: ValidatedRegistry;
  byModule: ReadonlyMap<string, ModuleContributions>;
  tools: readonly OrbitTool[];
  actionTypes: ReadonlyMap<string, ActionDefinition<any>>;
  jobs: ReadonlyMap<string, JobDef>;
  publicViews: ReadonlyMap<string, (row: any) => any>;
  periodic: readonly PeriodicTask[];
  actions: ReadonlyMap<string, ActionHandler>;
  telegramCallbacks: ReadonlyMap<
    string,
    { owner: string; handle: TelegramCallback }
  >;
  notifications: ReadonlyMap<string, RegisteredNotification>;
  connectionProviders: ReadonlyMap<
    string,
    ConnectionProvider & { owner: string }
  >;
  integrationDescriptors: readonly (IntegrationDescriptor & {
    owner: string;
  })[];
  projectIntegrations: readonly [string, ProjectIntegrationsContribution][];
  actionPermissions: ReadonlyMap<string, PermissionDef>;
  webhooks: ReadonlyMap<string, WebhookProvider & { owner: string }>;
  emailInbound: readonly {
    configuredMailboxesOnly?: boolean;
    owner: string;
    queueClass?: string;
    mailboxUse?: MailboxUse;
    ownedOnly?: boolean;
  }[];
  userNotifications: ReadonlyMap<
    string,
    UserNotificationKind & { owner: string; kind: string }
  >;
  publicRoutes: ReadonlyMap<string, readonly PublicRoute[]>;
  publicKeyUses: readonly (PublicKeyUse & { owner: string })[];
  apiScopes: ReadonlyMap<string, ApiScopeDef & { owner: string }>;
  webhookEvents: ReadonlyMap<string, WebhookEventDef & { owner: string }>;
  linkTypes: ReadonlyMap<string, LinkTypeDef & { owner: string }>;
  handoffs: ReadonlyMap<string, HandoffTarget & { owner: string }>;
  emailImport: ReadonlyMap<string, EmailImportTarget & { owner: string }>;
  automationResults: ReadonlyMap<
    string,
    AutomationResultHandler & { owner: string }
  >;
  eventTypes: ReadonlyMap<string, string>;
  subscriptions: readonly (EventSubscription & { owner: string })[];
  signals: readonly (SignalDefinition & { owner: string })[];
  /** Owner ("platform" or a module id) of each named contribution (WP2.4). */
  owners: {
    tools: ReadonlyMap<string, string>;
    actions: ReadonlyMap<string, string>;
    jobs: ReadonlyMap<string, string>;
    periodic: ReadonlyMap<string, string>;
    actionTypes: ReadonlyMap<string, string>;
  };
};
let registered: Registered | null = null;

/**
 * Registers the platform's own and every module's contributions. Names must
 * be unique; a module may only project the entity kinds it owns. Registering
 * the same registry again is a no-op (test setup and buildServer both do).
 */
export function registerContributions(
  registry: ValidatedRegistry,
  platform: ModuleContributions,
  modules: Readonly<Record<string, ModuleContributions>>,
) {
  if (registered?.registry === registry) return;
  const problems: string[] = [];
  const ordered: [string, ModuleContributions][] = [
    ["platform", platform],
    ...registry.order.map(
      (id) => [id, modules[id] ?? {}] as [string, ModuleContributions],
    ),
  ];
  for (const id of Object.keys(modules))
    if (!registry.order.includes(id))
      problems.push(`contributions for unknown module ${id}`);
  if (ordered.filter(([, c]) => c.readiness).length > 1)
    problems.push("more than one readiness provider");
  const tools: OrbitTool[] = [];
  const actionTypes = new Map<string, ActionDefinition<any>>();
  const jobs = new Map<string, JobDef>();
  const publicViews = new Map<string, (row: any) => any>();
  const periodic: PeriodicTask[] = [];
  const actions = new Map<string, ActionHandler>();
  const telegramCallbacks = new Map<
    string,
    { owner: string; handle: TelegramCallback }
  >();
  const notifications = new Map<string, RegisteredNotification>();
  const integrationDescriptors: (IntegrationDescriptor & { owner: string })[] =
    [];
  const projectIntegrations: [string, ProjectIntegrationsContribution][] = [];
  const connectionProviders = new Map<
    string,
    ConnectionProvider & { owner: string }
  >();
  const owners = {
    tools: new Map<string, string>(),
    actions: new Map<string, string>(),
    jobs: new Map<string, string>(),
    periodic: new Map<string, string>(),
    actionTypes: new Map<string, string>(),
  };
  for (const [owner, c] of ordered) {
    for (const tool of c.tools ?? [])
      owners.tools.set(tool.name, tool.alwaysOffered ? "platform" : owner);
    for (const name of Object.keys(c.actions ?? {}))
      owners.actions.set(name, owner);
    for (const job of c.jobs ?? []) owners.jobs.set(job.queueClass, owner);
    for (const task of c.periodic ?? []) owners.periodic.set(task.name, owner);
    for (const type of Object.keys(c.actionTypes ?? {}))
      owners.actionTypes.set(type, owner);
    for (const [prefix, handle] of Object.entries(
      c.telegram?.callbacks ?? {},
    )) {
      if (!CALLBACK_PREFIX.test(prefix))
        problems.push(`invalid Telegram callback prefix ${prefix}`);
      if (telegramCallbacks.has(prefix))
        problems.push(`Telegram callback ${prefix} registered twice`);
      telegramCallbacks.set(prefix, { owner, handle });
    }
    for (const kind of c.notifications?.kinds ?? []) {
      if (!NOTIFY_KIND.test(kind))
        problems.push(`invalid notification kind ${kind}`);
      if (notifications.has(kind))
        problems.push(`notification kind ${kind} registered twice`);
      notifications.set(kind, {
        owner,
        render: c.notifications!.render,
        preserveUncertainDelivery: c.notifications!.preserveUncertainDelivery,
      });
    }
    for (const [id, provider] of Object.entries(
      c.connections?.providers ?? {},
    )) {
      if (connectionProviders.has(id))
        problems.push(`connection provider ${id} registered twice`);
      if (
        provider.category &&
        !INTEGRATION_CATEGORIES.includes(provider.category)
      )
        problems.push(
          `connection provider ${id} has unknown category ${provider.category}`,
        );
      if (
        provider.authType &&
        !INTEGRATION_AUTH_TYPES.includes(provider.authType)
      )
        problems.push(
          `connection provider ${id} has unknown auth type ${provider.authType}`,
        );
      connectionProviders.set(id, { ...provider, owner });
    }
    for (const d of c.integrations ?? []) {
      if (!INTEGRATION_ID.test(d.id))
        problems.push(`invalid integration id ${d.id}`);
      if (integrationDescriptors.some((x) => x.id === d.id))
        problems.push(`integration ${d.id} registered twice`);
      if (!INTEGRATION_CATEGORIES.includes(d.category))
        problems.push(`integration ${d.id} has unknown category ${d.category}`);
      if (!INTEGRATION_AUTH_TYPES.includes(d.authType))
        problems.push(
          `integration ${d.id} has unknown auth type ${d.authType}`,
        );
      integrationDescriptors.push({ ...d, owner });
    }
    if (c.projectIntegrations && owner !== "platform")
      projectIntegrations.push([owner, c.projectIntegrations]);
    for (const [name, handler] of Object.entries(c.actions ?? {})) {
      if (actions.has(name)) problems.push(`action ${name} registered twice`);
      actions.set(name, handler);
    }
    for (const task of c.periodic ?? []) {
      if (periodic.some((t) => t.name === task.name))
        problems.push(`periodic task ${task.name} registered twice`);
      periodic.push(task);
    }
    for (const tool of c.tools ?? []) {
      if (tools.some((t) => t.name === tool.name))
        problems.push(`tool ${tool.name} registered twice`);
      const exposure = mcpExposureProblem(tool);
      if (exposure) problems.push(exposure);
      tools.push(tool);
    }
    for (const [type, def] of Object.entries(c.actionTypes ?? {})) {
      if (actionTypes.has(type))
        problems.push(`action type ${type} registered twice`);
      actionTypes.set(type, def);
    }
    for (const job of c.jobs ?? []) {
      if (jobs.has(job.queueClass))
        problems.push(`queue class ${job.queueClass} registered twice`);
      jobs.set(job.queueClass, job);
    }
    for (const [kind, view] of Object.entries(c.publicViews ?? {})) {
      if ((registry.kindOwner.get(kind) ?? null) !== owner)
        problems.push(`${owner} projects entity kind ${kind} it does not own`);
      publicViews.set(kind, view);
    }
  }
  // A module sets the permissions of its own actions only.
  const actionPermissions = new Map<string, PermissionDef>();
  for (const [owner, c] of ordered)
    for (const [name, permission] of Object.entries(
      c.actionPermissions ?? {},
    )) {
      if (owners.actions.get(name) !== owner)
        problems.push(
          `${owner} sets the permission of action ${name} it does not own`,
        );
      actionPermissions.set(name, permission);
    }
  // Public routes: modules only, distinct method and path per module.
  const publicRoutes = new Map<string, readonly PublicRoute[]>();
  for (const [owner, c] of ordered) {
    if (!c.publicRoutes?.length) continue;
    if (owner === "platform")
      problems.push("the platform has no public routes");
    const seen = new Set<string>();
    for (const route of c.publicRoutes) {
      if (!/^(\/[a-z][a-z0-9-]{0,30}){1,4}$/.test(route.path))
        problems.push(`${owner} public route ${route.path} is invalid`);
      if (route.path === "/session")
        problems.push(`${owner} public route /session is the platform's`);
      const id = `${route.method} ${route.path}`;
      if (seen.has(id))
        problems.push(`${owner} public route ${id} registered twice`);
      seen.add(id);
    }
    publicRoutes.set(owner, c.publicRoutes);
  }
  // Webhook providers: unique names, a queue class that exists.
  const webhooks = new Map<string, WebhookProvider & { owner: string }>();
  for (const [owner, c] of ordered)
    for (const [name, provider] of Object.entries(c.webhooks ?? {})) {
      if (!/^[a-z][a-z0-9_-]{1,30}$/.test(name))
        problems.push(`invalid webhook provider ${name}`);
      if (webhooks.has(name))
        problems.push(`webhook provider ${name} registered twice`);
      if (provider.direct) {
        if (
          !provider.bodies.length ||
          provider.bodies.some((b) => b !== "json" && b !== "form")
        )
          problems.push(`webhook provider ${name} accepts no known body`);
      } else if (!jobs.has(provider.queueClass))
        problems.push(
          `webhook provider ${name} uses unknown queue class ${provider.queueClass}`,
        );
      webhooks.set(name, { ...provider, owner });
    }
  // Inbound e-mail consumers: a queue class that exists.
  const emailInbound: Registered["emailInbound"][number][] = [];
  for (const [owner, c] of ordered)
    if (c.emailInbound) {
      if (c.emailInbound.queueClass && !jobs.has(c.emailInbound.queueClass))
        problems.push(
          `${owner} takes inbound e-mail with unknown queue class ${c.emailInbound.queueClass}`,
        );
      emailInbound.push({ owner, ...c.emailInbound });
    }
  // Public key uses (F-5), in registry order.
  const publicKeyUses: Registered["publicKeyUses"][number][] = [];
  for (const [owner, c] of ordered)
    if (c.publicKeyUse) publicKeyUses.push({ ...c.publicKeyUse, owner });
  // API key scopes (CH1.1): "<owner>:<capability>", unique by construction.
  const apiScopes = new Map<string, ApiScopeDef & { owner: string }>();
  for (const [owner, c] of ordered)
    for (const def of c.apiScopes ?? []) {
      if (!new RegExp(`^${owner}:[a-z][a-z0-9_.]{1,40}$`).test(def.key))
        problems.push(`invalid api scope ${def.key} of ${owner}`);
      if (apiScopes.has(def.key))
        problems.push(`api scope ${def.key} registered twice`);
      apiScopes.set(def.key, { ...def, owner });
    }
  // Outbound webhook events (CH1.3): "<owner>.<event>", unique.
  const webhookEvents = new Map<string, WebhookEventDef & { owner: string }>();
  for (const [owner, c] of ordered)
    for (const def of c.webhookEvents ?? []) {
      if (
        !new RegExp(`^${owner}(\\.[a-z][a-z0-9_]{1,40}){1,3}$`).test(def.type)
      )
        problems.push(`invalid webhook event ${def.type} of ${owner}`);
      if (webhookEvents.has(def.type))
        problems.push(`webhook event ${def.type} registered twice`);
      webhookEvents.set(def.type, { ...def, owner });
    }
  // Member notification kinds: valid, unique names.
  const userNotifications = new Map<
    string,
    UserNotificationKind & { owner: string; kind: string }
  >();
  for (const [owner, c] of ordered)
    for (const [kind, def] of Object.entries(c.userNotifications ?? {})) {
      if (!/^[a-z][a-z0-9_]{1,60}$/.test(kind))
        problems.push(`invalid notification kind ${kind}`);
      if (userNotifications.has(kind))
        problems.push(`notification kind ${kind} registered twice`);
      userNotifications.set(kind, { ...def, owner, kind });
    }
  // Link types (ADR 0016): "<owner>.<local type>", unique by construction.
  const linkTypes = new Map<string, LinkTypeDef & { owner: string }>();
  for (const [owner, c] of ordered)
    for (const [local, def] of Object.entries(c.linkTypes ?? {})) {
      if (!/^[a-z][a-z0-9_]{1,40}$/.test(local))
        problems.push(`invalid link type ${owner}.${local}`);
      linkTypes.set(`${owner}.${local}`, { ...def, owner });
    }
  // Handoff targets (ADR 0017): "<owner>.<name>", unique by construction.
  const handoffs = new Map<string, HandoffTarget & { owner: string }>();
  for (const [owner, c] of ordered)
    for (const [name, def] of Object.entries(c.handoffs ?? {})) {
      if (!/^[a-z][a-z0-9_]{1,40}$/.test(name))
        problems.push(`invalid handoff target ${owner}.${name}`);
      handoffs.set(`${owner}.${name}`, { ...def, owner });
    }
  // Takeovers of a mailbox message (ADR 0026).
  const emailImport = new Map<string, EmailImportTarget & { owner: string }>();
  for (const [owner, c] of ordered)
    for (const [name, def] of Object.entries(c.emailImport ?? {})) {
      if (!/^[a-z][a-z0-9_]{1,40}$/.test(name))
        problems.push(`invalid e-mail import target ${owner}.${name}`);
      emailImport.set(`${owner}.${name}`, { ...def, owner });
    }
  // Automation callback results (ADR 0017): one handler per event.
  const automationResults = new Map<
    string,
    AutomationResultHandler & { owner: string }
  >();
  for (const [owner, c] of ordered)
    for (const [event, def] of Object.entries(c.automationResults ?? {})) {
      if (!/^[a-z][a-z0-9_.]{1,63}$/.test(event))
        problems.push(`invalid automation result event ${event}`);
      if (automationResults.has(event))
        problems.push(`automation result ${event} registered twice`);
      automationResults.set(event, { ...def, owner });
    }
  // Domain events (ADR 0016): a publisher declares its own types; every
  // subscription names declared types or prefixes of them.
  const eventTypes = new Map<string, string>();
  for (const [owner, c] of ordered)
    for (const type of c.events?.publishes ?? []) {
      if (!EVENT_TYPE.test(type) || !type.startsWith(owner + "."))
        problems.push(`${owner} publishes invalid event type ${type}`);
      if (eventTypes.has(type))
        problems.push(`event type ${type} published twice`);
      eventTypes.set(type, owner);
    }
  // Triggerable events (ADR 0021): each is a published type of its module.
  const triggerTypes: string[] = [];
  for (const [owner, c] of ordered)
    for (const type of Object.keys(c.events?.triggers ?? {})) {
      if (eventTypes.get(type) !== owner)
        problems.push(`${owner} declares trigger ${type} it does not publish`);
      triggerTypes.push(type);
    }
  const subscriptions: (EventSubscription & { owner: string })[] = [];
  for (const [owner, c] of ordered)
    for (const declared of c.events?.subscribes ?? []) {
      const sub = declared.triggerableEvents
        ? {
            ...declared,
            types: [...new Set([...declared.types, ...triggerTypes])],
          }
        : declared;
      if (declared.triggerableEvents && !sub.types.length) continue;
      if (
        !/^[a-z][a-z0-9_-]{1,30}(\.[a-z][a-z0-9_]{1,40})+$/.test(sub.name) ||
        !sub.name.startsWith(owner + ".")
      )
        problems.push(`${owner} has invalid event subscriber ${sub.name}`);
      if (subscriptions.some((s) => s.name === sub.name))
        problems.push(`event subscriber ${sub.name} registered twice`);
      if (!sub.types.length)
        problems.push(`event subscriber ${sub.name} subscribes to nothing`);
      for (const type of sub.types)
        if (![...eventTypes.keys()].some((t) => eventMatches(type, t)))
          problems.push(
            `event subscriber ${sub.name} subscribes to undeclared ${type}`,
          );
      subscriptions.push({ ...sub, owner });
    }
  // Proactive signals (ADR 0023): "<owner>.<name>", a kind of the same
  // owner, declared event types; event signals run as derived subscribers
  // that do nothing (and are not queued) while ORBIT_PROACTIVE is off.
  const signals: (SignalDefinition & { owner: string })[] = [];
  const mappedKinds = new Set<string>();
  for (const [owner, c] of ordered)
    for (const def of c.signals ?? []) {
      const local = def.key.slice(owner.length + 1);
      if (
        !def.key.startsWith(owner + ".") ||
        !/^[a-z][a-z0-9_]{1,32}$/.test(local)
      )
        problems.push(`${owner} has invalid signal ${def.key}`);
      if (signals.some((s) => s.key === def.key))
        problems.push(`signal ${def.key} registered twice`);
      if (userNotifications.get(def.kind)?.owner !== owner)
        problems.push(
          `signal ${def.key} writes kind ${def.kind} its owner does not register`,
        );
      const source = def.source;
      if ("event" in source || "periodic" in source) {
        if (!def.detect) problems.push(`signal ${def.key} has no detector`);
        if (!def.titles || !Object.keys(def.titles).length)
          problems.push(`signal ${def.key} has no titles`);
      } else if (def.detect)
        problems.push(
          `signal ${def.key} maps existing notices and may not detect`,
        );
      if ("event" in source) {
        if (!source.event.length)
          problems.push(`signal ${def.key} subscribes to nothing`);
        for (const type of source.event)
          if (![...eventTypes.keys()].some((t) => eventMatches(type, t)))
            problems.push(`signal ${def.key} subscribes to undeclared ${type}`);
        subscriptions.push({
          name: `${owner}.signal_${local}`,
          types: source.event,
          owner,
          enabled: () => signalRuntime.enabled(),
          handler: (tx, scope, event) =>
            signalRuntime.runEvent({ ...def, owner }, tx, scope, event),
        });
      }
      if ("kinds" in source)
        for (const kind of Object.keys(source.kinds)) {
          if (userNotifications.get(kind)?.owner !== owner)
            problems.push(
              `signal ${def.key} maps kind ${kind} its owner does not register`,
            );
          if (mappedKinds.has(kind)) problems.push(`kind ${kind} mapped twice`);
          mappedKinds.add(kind);
        }
      if ("botKinds" in source)
        for (const kind of Object.keys(source.botKinds)) {
          if (notifications.get(kind)?.owner !== owner)
            problems.push(
              `signal ${def.key} maps bot kind ${kind} its owner does not register`,
            );
          if (mappedKinds.has(`bot:${kind}`))
            problems.push(`bot kind ${kind} mapped twice`);
          mappedKinds.add(`bot:${kind}`);
        }
      signals.push({ ...def, owner });
    }
  // A descriptor shares the catalog id space with the providers.
  for (const d of integrationDescriptors)
    if (connectionProviders.has(d.id))
      problems.push(`integration ${d.id} is also a connection provider`);
  if (problems.length)
    throw new Error(`MODULE_CONTRIBUTIONS_INVALID: ${problems.join("; ")}`);
  registerBusinessPartnerExtensions(ordered.flatMap(([, contribution]) => contribution.businessPartnerExtension ? [contribution.businessPartnerExtension] : []));
  registerCustomerObjectProviders(ordered.flatMap(([owner, contribution]) => (contribution.customerObjects ?? []).map(provider => ({ owner, provider }))));
  registered = {
    registry,
    byModule: new Map(ordered),
    tools,
    actionTypes,
    jobs,
    publicViews,
    periodic,
    actions,
    telegramCallbacks,
    notifications,
    connectionProviders,
    integrationDescriptors,
    projectIntegrations,
    actionPermissions,
    webhooks,
    emailInbound,
    userNotifications,
    publicRoutes,
    publicKeyUses,
    apiScopes,
    webhookEvents,
    linkTypes,
    handoffs,
    emailImport,
    automationResults,
    eventTypes,
    subscriptions,
    signals,
    owners,
  };
}

/**
 * How derived signal subscribers run (ADR 0023). platform/signals sets it
 * when it loads; until then a signal subscriber is off and does nothing.
 * Kept here so the registry never imports the signal runtime.
 */
export const signalRuntime: {
  enabled(): boolean;
  runEvent(
    def: SignalDefinition & { owner: string },
    tx: DbTx,
    scope: Scope,
    event: import("../events/types.ts").DomainEventView,
  ): Promise<void>;
} = {
  enabled: () => false,
  runEvent: async () => undefined,
};

/** Every registered signal with its owner, platform first. */
export function registeredSignals() {
  return current().signals;
}
/** A signal by key, or undefined. */
export function registeredSignal(key: string) {
  return current().signals.find((s) => s.key === key);
}
/** The severity a mapping or detector gives a member notification kind, if any. */
export function signalSeverityOf(kind: string) {
  for (const s of current().signals)
    if ("kinds" in s.source && kind in s.source.kinds)
      return s.source.kinds[kind];
  return undefined;
}
/** The signal that maps an owner-bot notice kind, with its severity, if any. */
export function botKindSignal(kind: string) {
  for (const s of current().signals)
    if ("botKinds" in s.source && kind in s.source.botKinds)
      return { signal: s, severity: s.source.botKinds[kind]! };
  return undefined;
}

/** True when a subscription pattern (exact, or a prefix ending ".*") covers the type. */
export function eventMatches(pattern: string, type: string) {
  return pattern.endsWith(".*")
    ? type.startsWith(pattern.slice(0, -1))
    : pattern === type;
}

/** A link type by full type ("work.task"), with its owner. */
export function registeredLinkType(type: string) {
  return current().linkTypes.get(type);
}

/** A handoff target by "<module>.<name>", or undefined. */
export function registeredHandoff(key: string) {
  return current().handoffs.get(key);
}

/** Every handoff target, by key. */
export function registeredHandoffs() {
  return current().handoffs;
}

/** The result handler of an automation event, or undefined. */
export function registeredAutomationResult(event: string) {
  return current().automationResults.get(event);
}

/** Triggerable event declarations (ADR 0021) with their module, by type. */
export function registeredTriggerableEvents(): ReadonlyMap<
  string,
  TriggerableEventDeclaration & { module: string }
> {
  const out = new Map<
    string,
    TriggerableEventDeclaration & { module: string }
  >();
  for (const [owner, c] of current().byModule)
    for (const [type, declaration] of Object.entries(
      c.events?.triggers ?? {},
    )) {
      if (!(c.events?.publishes ?? []).includes(type))
        throw new Error(
          `${owner} declares trigger ${type} it does not publish`,
        );
      out.set(type, { ...declaration, module: owner });
    }
  return out;
}
/** The module that publishes an event type, or undefined when undeclared. */
export function registeredEventPublisher(type: string) {
  return current().eventTypes.get(type);
}

/** Every subscriber of an event type, with its owner. */
export function registeredSubscribers(type: string) {
  return current().subscriptions.filter((s) =>
    s.types.some((pattern) => eventMatches(pattern, type)),
  );
}

/** A subscriber by name. */
export function registeredSubscriber(name: string) {
  return current().subscriptions.find((s) => s.name === name);
}

function current(): Registered {
  // Fail closed: without registration no tool, action type, job or
  // projection silently disappears.
  if (!registered) throw new Error("MODULE_CONTRIBUTIONS_NOT_REGISTERED");
  return registered;
}

/**
 * True when an owner's contributions count for a project: the platform's
 * always; an unavailable module's never (WP5.1); another module's when no
 * enabled set is given or it is in it (WP2.4).
 */
export function ownerEnabled(
  owner: string | undefined,
  enabled?: ReadonlySet<string>,
) {
  if (!owner || owner === "platform") return true;
  if (!moduleAvailable(owner)) return false;
  return !enabled || enabled.has(owner);
}
function fromOwners<T>(
  pick: (c: ModuleContributions) => T | undefined,
  enabled?: ReadonlySet<string>,
): T[] {
  return [...current().byModule.entries()]
    .filter(([owner]) => ownerEnabled(owner, enabled))
    .map(([, c]) => pick(c))
    .filter((v): v is T => Boolean(v));
}
/**
 * True unless the module's contributions report it unavailable for this
 * installation (WP5.1). Before registration every module counts available.
 */
export function moduleAvailable(id: string) {
  if (id === "platform") return true;
  const contribution = registered?.byModule.get(id);
  if (!contribution) return false;
  const definition = moduleDefinition(id);
  if (definition?.status === "planned") return false;
  if (definition?.installationFlag) {
    const config = loadConfig() as Record<string, unknown>;
    const configured = config[definition.installationFlag];
    const legacy = definition.legacyModule ? moduleDefinition(definition.legacyModule)?.installationFlag : undefined;
    if ((configured ?? (legacy ? config[legacy] : undefined)) !== "true") return false;
  }
  return contribution.available?.() ?? true;
}
/** The code an unavailable module's requests answer with. */
export function moduleUnavailableCode(id: string) {
  return registered?.byModule.get(id)?.unavailableCode ?? "MODULE_DISABLED";
}
/** HTTP compatibility only. The project still uses the shared activation check. */
export function moduleProjectDisabledCode(id: string) {
  return registered?.byModule.get(id)?.projectDisabledCode ?? "MODULE_DISABLED";
}
/** HTTP compatibility only; never changes the underlying entitlement decision. */
export function moduleEntitlementRequiredCode(id: string) {
  return registered?.byModule.get(id)?.entitlementRequiredCode ?? "MODULE_ENTITLEMENT_REQUIRED";
}
/** The validated registry the contributions were registered for. */
export function articleTablePriceContributions() {
  const { byModule } = current();
  return {
    salesPrices: byModule.get("sales")?.articleTableSalesPrices,
    purchasePrices: byModule.get("purchasing")?.articleTablePurchasePrices,
  };
}

export function registeredRegistry(): ValidatedRegistry {
  return current().registry;
}
export const registeredToolOwner = (name: string) =>
  current().owners.tools.get(name);
export const registeredActionOwner = (name: string) =>
  current().owners.actions.get(name);
export const registeredJobOwner = (queueClass: string) =>
  current().owners.jobs.get(queueClass);
/** The module (or "platform") whose action request type this is (WP4.5). */
export const registeredActionTypeOwner = (type: string) =>
  current().owners.actionTypes.get(type);

/**
 * Assistant tools of every module, platform first, then in registry order;
 * only those of enabled modules when an enabled set is given (WP2.4).
 */
export function registeredTools(
  enabled?: ReadonlySet<string>,
): readonly OrbitTool[] {
  const { tools, owners } = current();
  // Always filtered: without an enabled set, unavailable modules (support
  // without ORBIT_SUPPORT) still offer nothing (WP5.6).
  return tools.filter((t) => ownerEnabled(owners.tools.get(t.name), enabled));
}
/**
 * The project configuration sections of enabled owners, platform first:
 * [id, owner, section]. Section ids are unique across owners.
 */
export function registeredConfigurationSections(
  enabled?: ReadonlySet<string>,
): Array<{ id: string; owner: string; section: ConfigurationSection }> {
  const out: Array<{
    id: string;
    owner: string;
    section: ConfigurationSection;
  }> = [];
  for (const [owner, c] of current().byModule)
    if (ownerEnabled(owner, enabled))
      for (const [id, section] of Object.entries(
        c.configurationSections ?? {},
      )) {
        if (out.some((s) => s.id === id))
          throw new Error(`configuration section ${id} registered twice`);
        out.push({ id, owner, section });
      }
  return out;
}
export function registeredActionType(type: string) {
  return current().actionTypes.get(type);
}
/** Every registered action type, for registry-wide checks such as the MCP-proposable set. */
export function registeredActionTypes(): ReadonlyMap<
  string,
  ActionDefinition<any>
> {
  return current().actionTypes;
}
export function registeredJobs(): ReadonlyMap<string, JobDef> {
  return current().jobs;
}
/**
 * Scheduler contributions in the order the sweep ran before WP1.6: modules in
 * dependency order, then the platform (periodic source sync).
 */
export function registeredSchedulers(
  enabled?: ReadonlySet<string>,
): SchedulerContribution[] {
  const all = [...current().byModule.entries()].filter(([id]) =>
    ownerEnabled(id, enabled),
  );
  return [
    ...all.filter(([id]) => id !== "platform"),
    ...all.filter(([id]) => id === "platform"),
  ]
    .map(([, c]) => c.scheduler)
    .filter((s): s is SchedulerContribution => Boolean(s));
}
export function registeredPublicView(kind: string) {
  return current().publicViews.get(kind);
}

/**
 * Knowledge impact handlers: platform first, then modules in registry order.
 * Never filtered by activation: they protect data integrity, not features
 * (plans/orbit-modularization/05 §4).
 */
export function registeredImpactHandlers(): readonly ImpactHandler[] {
  return [...current().byModule.values()]
    .map((c) => c.knowledgeImpact)
    .filter((h): h is ImpactHandler => Boolean(h));
}

/**
 * Release-gate dependents with their module, in registry order; the caller
 * filters by activation and by the member's module role.
 */
export function registeredReleaseGateDependents(): ReadonlyArray<{
  moduleId: string;
  list: NonNullable<ModuleContributions["releaseGateDependents"]>;
}> {
  return [...current().byModule.entries()].flatMap(([moduleId, c]) =>
    c.releaseGateDependents
      ? [{ moduleId, list: c.releaseGateDependents }]
      : [],
  );
}

/** Pause and resume hooks: platform first, then modules in registry order. */
export function registeredHooks(): ProjectHooks[] {
  return [...current().byModule.values()]
    .map((c) => c.hooks)
    .filter((h): h is ProjectHooks => Boolean(h));
}
/** Retention contributions, in the same order as the hooks. */
export function registeredRetention(): RetentionContribution[] {
  return [...current().byModule.values()]
    .map((c) => c.retention)
    .filter((r): r is RetentionContribution => Boolean(r));
}
/** Entity kinds the project export leaves out (declared `exported: false`). */
export function unexportedKinds(): readonly string[] {
  return current().registry.unexportedKinds;
}

/** Periodic worker tasks: platform first, then modules in registry order. */
export function registeredPeriodicTasks(
  enabled?: ReadonlySet<string>,
): readonly PeriodicTask[] {
  const { periodic, owners } = current();
  return periodic.filter(
    (t) =>
      t.retentionWhileDisabled ||
      ownerEnabled(owners.periodic.get(t.name), enabled),
  );
}
export function registeredPeriodicTask(name: string) {
  return current().periodic.find((t) => t.name === name);
}
/** Worker start hooks, in the same order. */
export function workerStartHooks(): Array<() => void> {
  return [...current().byModule.values()]
    .map((c) => c.onWorkerStart)
    .filter((h): h is () => void => Boolean(h));
}

/** The public routes of every module that has some, by module. */
export function registeredPublicRoutes(): ReadonlyMap<
  string,
  readonly PublicRoute[]
> {
  return current().publicRoutes;
}

/** The modules' uses of public keys with their owner, in registry order (F-5). */
export function registeredPublicKeyUses() {
  return current().publicKeyUses;
}

/** Every API key scope with its owner (CH1.1). */
export function registeredApiScopes() {
  return current().apiScopes;
}

/** Every outbound webhook event type with its owner (CH1.3). */
export function registeredWebhookEvents() {
  return current().webhookEvents;
}

/** A member notification kind with its owner, or undefined (WP4.7). */
export function registeredUserNotification(kind: string) {
  return current().userNotifications.get(kind);
}
/** Every member notification kind, in registry order. */
export function registeredUserNotifications() {
  return [...current().userNotifications.values()];
}

/** The modules that take inbound e-mail, in registry order (WP4.7). */
/** True when a module's files are reachable through its own routes only. */
export function registeredPrivateFiles(moduleId: string) {
  return current().byModule.get(moduleId)?.files?.privateToModule === true;
}

export function registeredFileReadPermission(moduleId: string) {
  return current().byModule.get(moduleId)?.files?.readPermission;
}

export function registeredEmailSourceAttachment(moduleId: string) {
  return current().byModule.get(moduleId)?.emailSourceAttachment;
}

export function registeredEmailInbound() {
  return current().emailInbound;
}

/**
 * A permission a module declares, by key, for a check by a module that may
 * not import the declaring one (ADR 0026); undefined for an unknown key.
 */
export function registeredPermission(key: string): PermissionDef | undefined {
  for (const module of current().registry.modules) {
    const found = module.permissions.find((p) => p.key === key);
    if (found) return found;
  }
  return undefined;
}

/** The e-mail import targets (ADR 0026), by "<module>.<name>". */
export function registeredEmailImports() {
  return current().emailImport;
}

/** A webhook provider with its owner, or undefined for an unknown name. */
export function registeredWebhook(name: string) {
  return current().webhooks.get(name);
}

/** The permission a module declared for its action, or undefined. */
export function registeredActionPermission(
  name: string,
): PermissionDef | undefined {
  return current().actionPermissions.get(name);
}

/** The handler of a project action, or undefined for an unknown name. */
export function registeredAction(name: string): ActionHandler | undefined {
  return current().actions.get(name);
}
/** Every registered action name. */
export function registeredActionNames(): string[] {
  return [...current().actions.keys()];
}

/**
 * Attention contributions with their module, in registry order (UI
 * restructure §4.1). The platform's own items are not among them.
 */
export function registeredAttention(): Array<[string, AttentionContribution]> {
  return [...current().byModule.entries()].flatMap(([owner, c]) =>
    owner !== "platform" && c.attention
      ? [[owner, c.attention] as [string, AttentionContribution]]
      : [],
  );
}

/** The modules' `my_overview` parts with their module, in registry order (ADR 0022). */
export function registeredAssistantOverviews(): Array<
  [string, AssistantOverviewContribution]
> {
  return [...current().byModule.entries()].flatMap(([owner, c]) =>
    owner !== "platform" && c.assistantOverview
      ? [
          [owner, c.assistantOverview] as [
            string,
            AssistantOverviewContribution,
          ],
        ]
      : [],
  );
}

/** Attention status contributions with their module, in registry order. */
export function registeredAttentionStatus(): Array<
  [string, AttentionStatusContribution]
> {
  return [...current().byModule.entries()].flatMap(([owner, c]) =>
    owner !== "platform" && c.attentionStatus
      ? [[owner, c.attentionStatus] as [string, AttentionStatusContribution]]
      : [],
  );
}

/** Route registrations: platform first, then modules in registry order. */
export function registeredRoutes(): RoutesContribution[] {
  return fromOwners((c) => c.routes);
}
/** Route registrations with their owner, for the activation guard (WP2.4). */
export function registeredRoutesByOwner(): Array<[string, RoutesContribution]> {
  return [...current().byModule.entries()].flatMap(([owner, c]) =>
    c.routes ? [[owner, c.routes] as [string, RoutesContribution]] : [],
  );
}

/**
 * The registered readiness provider, if any; with `enabled`, only one whose
 * owner is enabled for the project (a disabled module's readiness is not
 * the project's).
 */
export function registeredReadiness(
  enabled?: ReadonlySet<string>,
): ReadinessProvider | undefined {
  return [...current().byModule.entries()].find(
    ([owner, c]) => c.readiness && ownerEnabled(owner, enabled),
  )?.[1].readiness;
}
/** Channel directories: platform first, then modules in registry order. */
export function registeredChannelDirectories(): ChannelDirectory[] {
  return [...current().byModule.values()]
    .map((c) => c.channelDirectory)
    .filter((d): d is ChannelDirectory => Boolean(d));
}

/** Agent templates of the enabled owners, platform first; keys are unique. */
export function registeredAgentTemplates(
  enabled?: ReadonlySet<string>,
): Array<AgentTemplate & { module: string }> {
  const out: Array<AgentTemplate & { module: string }> = [];
  for (const [owner, c] of current().byModule)
    if (ownerEnabled(owner, enabled))
      for (const template of c.agentTemplates ?? []) {
        if (out.some((t) => t.key === template.key))
          throw new Error(`agent template ${template.key} registered twice`);
        out.push({ ...template, module: owner });
      }
  return out;
}

/** Managed-agent listings of the enabled owners, platform first, then modules in registry order. */
export function registeredAgentListings(
  enabled?: ReadonlySet<string>,
): Array<{ module: string; list: AgentListingsContribution }> {
  const out: Array<{ module: string; list: AgentListingsContribution }> = [];
  for (const [owner, c] of current().byModule)
    if (c.agentListings && ownerEnabled(owner, enabled))
      out.push({ module: owner, list: c.agentListings });
  return out;
}

/** Assistant contributions: platform first, then modules in registry order. */
export function registeredAssistants(
  enabled?: ReadonlySet<string>,
): AssistantContribution[] {
  return fromOwners((c) => c.assistant, enabled);
}

/** Conversation sections: platform first, then modules in registry order. */
export function registeredConversationSections(
  enabled?: ReadonlySet<string>,
): ConversationSections[] {
  return fromOwners((c) => c.conversationSections, enabled);
}

/**
 * The handler of a Telegram button by its callback_data prefix, with its
 * owner for the activation check, or undefined for an unknown prefix.
 */
export function registeredTelegramCallback(prefix: string) {
  return current().telegramCallbacks.get(prefix);
}
/** Whether the owner's Telegram bot is on: one contributor says so. */
export function telegramContributorEnabled(): boolean {
  return [...current().byModule.values()].some(
    (c) => c.telegram?.enabled?.() === true,
  );
}

/**
 * A notification kind with its owner and renderer, or undefined for a kind
 * no one registered (WP2.5b).
 */
export function registeredNotification(kind: string) {
  return current().notifications.get(kind);
}

/** A connection provider with its owner, or undefined (WP2.5c). */
export function registeredConnectionProvider(id: string) {
  return current().connectionProviders.get(id);
}
/** Every connection provider id: platform first, then registry order. */
export function registeredConnectionProviderIds(): string[] {
  return [...current().connectionProviders.keys()];
}
/** Every integration descriptor with its owner: platform first, then registry order. */
export function registeredIntegrationDescriptors(): Array<
  IntegrationDescriptor & { owner: string }
> {
  return [...current().integrationDescriptors];
}
/** The modules' project integration listings, in registry order. */
export function registeredProjectIntegrations(): Array<
  [string, ProjectIntegrationsContribution]
> {
  return [...current().projectIntegrations];
}

/** Optional analytics adapters retain ownership and authorization in their module. */
export function registeredAnalyticsSummary(
  source: string,
): AnalyticsSummaryContribution | undefined {
  const matches = fromOwners((c) => c.analyticsSummaries?.[source]);
  if (matches.length > 1)
    throw new Error("Duplicate analytics source contribution");
  return matches[0];
}

export function registeredOrganicAnalytics(
  source: string,
): OrganicAnalyticsContribution | undefined {
  const matches = fromOwners((c) => c.organicAnalytics?.[source]);
  if (matches.length > 1)
    throw new Error("Duplicate organic analytics source contribution");
  return matches[0];
}

export function registeredTeamSources(): Array<[string, TeamSource]> {
  return [...current().byModule.entries()].flatMap(([key, c]) =>
    c.teamSource ? [[key, c.teamSource] as [string, TeamSource]] : [],
  );
}

/** A registered document owner retains activation and permission checks. */
export function registeredDocumentReference(owner: string) {
  return current().byModule.get(owner)?.releasedDocumentReference;
}

export function registeredProductRecallTask() {
  return current().byModule.get("work")?.productRecallTask;
}

export function registeredProductRecallTrace(owner: string) {
  return current().byModule.get(owner)?.productRecallTrace;
}

export function registeredWorkMilestoneBilling() {
  return current().byModule.get("work")?.workMilestoneBilling;
}

export function registeredCommerceCredentialAccess() {
  return registered?.byModule.get("commerce")?.commerceCredentialAccess;
}

export function registeredCommercePricingAccess() {
  return registered?.byModule.get("commerce")?.commercePricingAccess;
}

export function registeredCommerceResourceAccess() {
  return registered?.byModule.get("commerce")?.commerceResourceAccess;
}

export function registeredCommerceSalesChannels() {
  return registered?.byModule.get("commerce")?.commerceSalesChannels;
}

export function registeredCommercePartnerOrderSource() {
  return registered?.byModule.get("commerce")?.commercePartnerOrderSource;
}

export function registeredCommerceSalesOrderImport() {
  if (!moduleAvailable("commerce")) return undefined;
  return registered?.byModule.get("commerce")?.commerceSalesOrderImport;
}

export function registeredCommerceSalesOrderReviewSource() {
  if (!moduleAvailable("commerce")) return undefined;
  return registered?.byModule.get("commerce")?.commerceSalesOrderReviewSource;
}

export function registeredSalesMilestoneOrderReference() {
  return current().byModule.get("sales")?.salesMilestoneOrderReference;
}

export function registeredSalesAdvanceRequest() {
  return current().byModule.get("sales")?.salesAdvanceRequest;
}

export function registeredFinanceAdvanceBalance() {
  return current().byModule.get("finance")?.financeAdvanceBalance;
}

export function registeredRepresentativesContract() {
  return registered?.byModule.get("representatives")?.representatives;
}

export function registeredRepresentativeEventOrders() {
  return current().byModule.get("sales")?.representativeEventOrders;
}

export function registeredRepresentativeInvoiceSource() {
  return current().byModule.get("sales")?.representativeInvoiceSource;
}

export function registeredRepresentativePaymentSource() {
  return current().byModule.get("finance")?.representativePaymentSource;
}

export function registeredOrderProductReference(owner: string) {
  return current().byModule.get(owner)?.orderProductReference;
}

export function registeredOpenStockPurchaseCommitment() {
  return current().byModule.get("purchasing")?.hasOpenStockPurchaseCommitment;
}

export function registeredInventoryPlanningPurchasing() {
  return current().byModule.get("purchasing")?.inventoryPlanningPurchasing;
}

export function registeredInventoryPlanningSales() {
  return current().byModule.get("sales")?.inventoryPlanningSales;
}

export function registeredSalesReceiptAllocation() {
  return current().byModule.get("sales")?.salesReceiptAllocation;
}

export function registeredSalesOrderReviewReceipts() {
  return current().byModule.get("sales")?.salesOrderReviewReceipts;
}

export function registeredInventoryValuationReceiptEvidence() {
  return current().byModule.get("purchasing")?.inventoryValuationReceiptEvidence;
}

export function registeredPurchaseReceiptOrigin() {
  return current().byModule.get("purchasing")?.purchaseReceiptOrigin;
}

export function registeredPurchaseReplacementReceiptOrigin() {
  return current().byModule.get("purchasing")?.purchaseReplacementReceiptOrigin;
}

export function registeredSupplierReturnOrigin() {
  return current().byModule.get("purchasing")?.supplierReturnOrigin;
}

/** Providers retain their own object and personnel authorization. */
export function registeredTimeAvailability(owner: string = "hr") {
  return current().byModule.get(owner)?.timeAvailability;
}

const apiRouteManifest = new Map<string, Array<{ method: string; path: string }>>();
/** Populated by the composition root's actual Fastify registration, never a second route list. */
export function recordModuleApiRoute(owner: string, method: string | string[], path: string) {
  const routes = apiRouteManifest.get(owner) ?? [];
  for (const verb of Array.isArray(method) ? method : [method]) {
    if (!routes.some(route => route.method === verb && route.path === path)) routes.push({ method: verb, path });
  }
  apiRouteManifest.set(owner, routes);
}

/** Reviewable manifest assembled from the authoritative catalog and registered contributions. */
export function registeredModuleManifests() {
  return current().registry.modules.map(module => {
    const contribution = current().byModule.get(module.id)!;
    return {
      ...module.definition, id: module.id, version: module.version, displayName: module.displayName,
      dependsOn: module.dependsOn, installed: moduleAvailable(module.id), defaultEnabled: module.defaultEnabled,
      permissions: module.permissions, dataOwnership: { tables: module.tables, entityKinds: module.entityKinds },
      apiRoutes: apiRouteManifest.get(module.id) ?? [],
      settings: Object.keys(contribution.configurationSections ?? {}),
      workers: (contribution.jobs ?? []).map(job => job.queueClass),
      backgroundTasks: (contribution.periodic ?? []).map(task => task.name),
      domainEvents: contribution.events?.publishes ?? [],
      contributions: Object.keys(contribution).filter(key => key !== "available"),
      mcpCapabilities: (contribution.tools ?? []).filter(tool => tool.exposure?.mcp).map(tool => tool.name),
      agentCapabilities: (contribution.tools ?? []).map(tool => tool.name),
    };
  });
}

export function registeredWebsiteAnalytics(source:string):WebsiteAnalyticsProvider|undefined {
 const matches=fromOwners(c=>c.websiteAnalytics?.[source]);
 if(matches.length>1) throw new Error("Duplicate website analytics source contribution");
 return matches[0];
}

export function registeredAnalyticsHistorySource(
  source: string,
): AnalyticsHistorySource | undefined {
  const matches = fromOwners(c => c.analyticsHistorySources?.[source]);
  if (matches.length > 1)
    throw new Error("Duplicate analytics history source contribution");
  return matches[0];
}

export function registeredValidateShippingClass() {
  return current().byModule.get("logistics")?.validateShippingClass;
}
