/** Explicit migration/grant command. Never imported by an application process. */
import { Client } from "pg";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const args = new Set(process.argv.slice(2));
const env = (key: string) => {
  const value = process.env[key];
  if (!value) throw new Error(`${key} is required`);
  return value;
};
const urls = {
  migration: new URL(env("MIGRATION_DATABASE_URL")),
  app: new URL(env("DATABASE_URL")),
  auth: new URL(env("AUTH_DATABASE_URL")),
};
function sameDatabase(a: URL, b: URL) {
  return (
    a.protocol === b.protocol &&
    a.hostname === b.hostname &&
    a.port === b.port &&
    a.pathname === b.pathname
  );
}
if (
  !sameDatabase(urls.migration, urls.app) ||
  !sameDatabase(urls.migration, urls.auth)
)
  throw new Error("All role URLs must point to the same database");
if (!["postgres:", "postgresql:"].includes(urls.migration.protocol))
  throw new Error("PostgreSQL URL required");
if (
  !["localhost", "127.0.0.1", "[::1]"].includes(urls.migration.hostname) &&
  (!args.has("--allow-remote-migration") || !process.env.ORBIT_RELEASE_APPROVAL)
)
  throw new Error(
    "Remote database requires --allow-remote-migration and ORBIT_RELEASE_APPROVAL change reference",
  );
const roles = [
  {
    name: decodeURIComponent(urls.app.username),
    password: decodeURIComponent(urls.app.password),
  },
  {
    name: decodeURIComponent(urls.auth.username),
    password: decodeURIComponent(urls.auth.password),
  },
];
if (roles[0]!.name !== "orbit_app" || roles[1]!.name !== "orbit_auth")
  throw new Error(
    "This schema requires the separate orbit_app and orbit_auth roles",
  );
if (
  roles.some((role) => role.password.length < 24) ||
  urls.migration.username === urls.app.username ||
  urls.migration.username === urls.auth.username
)
  throw new Error(
    "Distinct migrator and strong dedicated role credentials are required",
  );
const identifier = (value: string) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value))
    throw new Error("Invalid SQL identifier");
  return '"' + value + '"';
};
const literal = (value: string) => "'" + value.replaceAll("'", "''") + "'";
const migrator = new Client({ connectionString: urls.migration.toString() });
try {
  await migrator.connect();
  await migrator.query("SET standard_conforming_strings = on");
  for (const role of roles) {
    const found = await migrator.query(
      "SELECT rolcanlogin,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,rolreplication FROM pg_roles WHERE rolname=$1",
      [role.name],
    );
    if (!found.rowCount)
      await migrator.query(
        `CREATE ROLE ${identifier(role.name)} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT PASSWORD ${literal(role.password)}`,
      );
    else {
      const r = found.rows[0];
      if (
        !r.rolcanlogin ||
        r.rolsuper ||
        r.rolbypassrls ||
        r.rolcreatedb ||
        r.rolcreaterole ||
        r.rolreplication
      )
        throw new Error(
          "Existing application role has unsafe attributes; manual role repair required",
        );
    }
    const memberships = await migrator.query(
      "SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname=$1",
      [role.name],
    );
    if (memberships.rowCount)
      throw new Error(
        "Application roles must not inherit or assume other roles",
      );
  }
  if (!args.has("--grants-only")) {
    const prismaEntry = require.resolve("prisma/build/index.js");
    const config = fileURLToPath(
      new URL("../packages/db/prisma.config.ts", import.meta.url),
    );
    const result = spawnSync(
      process.execPath,
      [prismaEntry, "migrate", "deploy", "--config", config],
      {
        env: process.env,
        encoding: "utf8",
        maxBuffer: 4_000_000,
        timeout: 120000,
      },
    );
    // CLI output can contain datasource descriptions; never relay credentials or raw SQL errors.
    if (result.status !== 0)
      throw new Error(
        "Migration failed; inspect sanitized local migration diagnostics",
      );
  }
  await migrator.query("BEGIN");
  await migrator.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
  await migrator.query(
    "REVOKE ALL ON ALL TABLES IN SCHEMA public FROM orbit_app, orbit_auth",
  );
  await migrator.query("GRANT USAGE ON SCHEMA public TO orbit_app, orbit_auth");
  const authTables = [
    "user",
    "session",
    "account",
    "verification",
    "twoFactor",
    "Workspace",
    "WorkspaceMember",
    "Project",
    "ProjectMember",
    // OAuth provider for MCP clients (Track M, WP-M1): auth role only.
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
    // Module-level roles (WP4.5): tenancy data, like ProjectMember.
    "ProjectMemberModuleRole",
    // Public client keys (WP4.2b): resolved without a project scope.
    "PublicClientKey",
    // Project API keys (ADR 0029, CH1.1): resolved without a project scope.
    "ApiKey",
    // Invitations (ADR 0013): control plane, never the business role.
    "Invitation",
    "InvitationProjectGrant",
    // Central connections, AI profiles and knowledge shares (ADR 0014).
    "Connection",
    "ConnectionSecret",
    "ConnectionGrant",
    "SpendCounter",
    "AiProfile",
    "AiModelPrice",
    "KnowledgeShare",
    "WorkflowBinding",
    // Central AI budget (plans/ai-central-management.md, phase C).
    "OrganizationAiBudget",
    "OrganizationModule",
    "OrganizationEntitlement",
    "OrganizationSpendCounter",
  ];
  await migrator.query(
    `GRANT SELECT,INSERT,UPDATE,DELETE ON ${authTables.map(identifier).join(",")} TO orbit_auth`,
  );
  await migrator.query(
    'GRANT SELECT,DELETE ON "DeletedProjectObject" TO orbit_auth',
  );
  await migrator.query(
    'GRANT UPDATE ("nextAttemptAt") ON "DeletedProjectObject" TO orbit_auth',
  );
  const business = [
    "Entity",
    "EntityVersion",
    "Outbox",
    "BudgetReservation",
    "KnowledgeDocument",
    "DocumentVersion",
    "KnowledgeChunk",
    "ChunkEmbedding",
    "KnowledgeIndex",
    "ProjectMarketingProfile",
    "ProjectMarketingProfileVersion",
    "ChatConversation",
    "ChatMessage",
    "ChatRun",
    "ChatProposal",
    "AgentRun",
    "AgentSpan",
    // Agent work orders (ADR 0021); deleted by retention and with their
    // project.
    "AgentWorkOrder",
    "AgentScheduleSlot",
    "AgentScheduleCursor",
    // Platform files (WP4.6) and their content with the database backend.
    "File",
    "FileBlob",
    // Member notifications (WP4.7), private per member by RLS.
    "Notification",
    "NotificationPreference",
    "ProjectHomeLayout",
    // Support (WP5.1).
    "SupportInbox",
    "SupportContact",
    "SupportContactIdentity",
    "SupportTicket",
    "SupportMessage",
    "SupportAttachment",
    "SupportTicketEvent",
    "SupportTicketCounter",
    // Finance master data and exchange rates.
    "FinanceAccount",
    "FinanceCategory",
    "FinanceCostCenter",
    "FinanceCounterparty",
    "CrmCompany",
    "CrmContact",
    "ClientDocument",

    "FinanceMailbox",
    "FinanceRecurring",
    "FinanceFxRate",
    // Project management (ADR 0016); its history is append-only below.
    "WorkInitiative",
    "WorkMilestone",
    "WorkTaskCounter",
    "WorkMeetingSeries",
    "WorkMeetingSession",
    "WorkMeetingDecision",
    "WorkChatRoom",
    "WorkChatMessage",
    "WorkTimeEntry",
    "WorkMailIntake",
    "WorkTask",
    "WorkChecklistItem",
    "WorkTaskDependency",
    "WorkComment",
    "WorkAttachment",
    "WorkTaskWatcher",
    // AI project manager (ADR 0017); plan proposals and coding runs are
    // kept below.
    "WorkPmState",
    "WorkPmFinding",
    "WorkPmReport",
    // Issue center (ADR 0018); reports, history and deliveries are kept
    // below.
    "IssueCounter",
    "Issue",
    "IssueAttachment",
    "IssueDuplicateCandidate",
    "IssueExternalRef",
    // Social module (ADR 0020); publications, delivery attempts and metric
    // snapshots are restricted below.
    "SocialAccount",
    "SocialPost",
    "SocialPostVariant",
    "SocialPostMedia",
    "SocialAccountThrottle",
    "SocialOAuthState",
    "SocialProviderState",
    "SocialMediaAsset",
    // Webmail module (ADR 0026).
    "WebmailMailbox",
    "WebmailMailboxGrant",
    "WebmailSession",
    "WebmailConversion",
    // Ads module (ADR 0025); AdAccount is restricted below.
    "AdOAuthState",
    "AdProviderThrottle",
    "AdSyncState",
    // SEO validates provider bindings; OAuth states expire.
    "SeoWebsiteProperty",
    "SeoOAuthState",
    "SeoWebsiteIntelligence",
    "SeoIntelligenceRun",
    "SeoPerformanceDaily",
    "SeoSnapshot",
    "SeoRecommendation",
    "SeoKeywordCluster",
    "SeoKeyword",
    "SeoKeywordMeasurement",
    "SeoKeywordFavorite",
    "SeoKeywordResearch",
    "SeoKeywordBudget",
    "SeoKeywordBudgetMonth",
    "SeoCompetitor",
    "SeoRankTracking",
    "SeoRankObservation",
    "SeoContentPage",
  ];
  await migrator.query(
    `GRANT SELECT,INSERT,UPDATE,DELETE ON ${business.map(identifier).join(",")} TO orbit_app`,
  );
  await migrator.query(`
    GRANT SELECT, INSERT, UPDATE ON "PackWorkstation", "PackDevice", "PackPilotRoute", "PackTask", "PackSession" TO orbit_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "PackStationGrant" TO orbit_app;
    GRANT SELECT, INSERT ON "PackReceipt", "PackPieceShipment" TO orbit_app;
  `);
  await migrator.query('REVOKE DELETE ON "OrganizationModule","OrganizationEntitlement" FROM orbit_auth');
  await migrator.query('GRANT SELECT,INSERT,UPDATE ON "SeoGeoPrompt" TO orbit_app');
  // AP03 history is append-only for the application; tenant teardown still cascades.
  await migrator.query('GRANT SELECT,INSERT ON "SeoContentBriefRevision","SeoStrategyMeasureEvent","SeoStrategyReport" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT,UPDATE ON "SeoContentBrief","SeoConversionGoalMapping","SeoStrategyGoal","SeoStrategyMeasure","SeoStrategyAutomation" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "FinanceDocumentHandoff" TO orbit_app');
  await migrator.query('GRANT UPDATE ("invoiceId") ON "FinanceIssuedInvoice" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "FinancePaymentNotice" TO orbit_app');
  await migrator.query(
    'GRANT SELECT,INSERT ON "RepresentativeAssignmentRevision","RepresentativeEventReceipt" TO orbit_app',
  );
  await migrator.query('GRANT SELECT,INSERT ON "FinanceRefundIntent","FinanceRefundEvent" TO orbit_app');
  await migrator.query('GRANT UPDATE (status,"paymentId","externalReference","externalReferenceKey","updatedAt") ON "FinanceRefundIntent" TO orbit_app');
  // EOP #37: bindings/history cannot be deleted or rebound by the app role.
  await migrator.query('GRANT SELECT,INSERT ON "LogisticsDirectFulfillment" TO orbit_app');
  await migrator.query('GRANT UPDATE ("deliveryId","shipmentId","releaseHash","dispatchHash","cancelHash",state,version,quote) ON "LogisticsDirectFulfillment" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "FinanceTrackingEvent","FinanceShipment","FinanceReturnCase","CustomerPortalMember","CustomerPortalGrant" TO orbit_app');
  await migrator.query('GRANT UPDATE ("bookingState","leaseToken","leaseUntil","labelFileId","bookingId","trackingNumber","costMinor","currency","costBasis",status,"lastEventAt",parcel,lines,"workflowVersion","cancellationState",cancellation,"handedOverAt","workflowTrackingCheckedAt") ON "FinanceShipment" TO orbit_app');
  await migrator.query('GRANT UPDATE (state,"receivedAt") ON "FinanceReturnCase" TO orbit_app');
  await migrator.query(
    'GRANT SELECT,INSERT ON "LogisticsReturnLine","LogisticsReturnReceipt","LogisticsReturnReceiptLine","LogisticsReturnDisposition","LogisticsReturnDispositionLine","LogisticsReturnReplacement" TO orbit_app',
  );
  await migrator.query('GRANT UPDATE ("redeemedAt","userId","revokedAt") ON "CustomerPortalMember" TO orbit_app');
  await migrator.query('GRANT UPDATE ("revokedAt") ON "CustomerPortalGrant" TO orbit_app');
  // EOP #36: append-only snapshots/events; no deletion of pilot history.
  await migrator.query('GRANT SELECT,INSERT ON "FinanceIssuerRelease","FinanceStockMovement","FinanceDelivery","FinanceIssuedInvoice","FinanceSubscriptionPeriod","WorkEquipmentEvent","WorkInstructionRevision" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "SalesOrderConfirmation","SalesOrderRevision","SalesDeliverySource" TO orbit_app');
  await migrator.query(`DO $$ BEGIN
    IF to_regclass('public."SalesPickConfirmation"') IS NOT NULL THEN
      GRANT SELECT,INSERT ON "SalesPickConfirmation" TO orbit_app;
    END IF;
  END $$`);
  await migrator.query('GRANT SELECT,INSERT ON "SalesAdvanceRequest","FinanceAdvanceReceipt","FinanceAdvanceAction", "FinanceAdvanceApplication" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "SalesProcessProfileRevision","SalesOrderProcessAssignment" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "SalesDiscountApprovalRule" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "SalesPriceList","SalesPriceListRevision","SalesPriceRule","SalesPriceRuleRevision" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "SalesVariantPricePolicyRevision" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "SalesPricingDraft","SalesPricingDraftRevision" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "SalesPricingPublication","SalesPricingPublicationEntry" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "SalesOfferPriceEvidence" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "SalesArticleMarginRevision" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT ON "ErpTransferRun", "ErpTransferTemplate", "ErpTransferIdentity" TO orbit_app');
  await migrator.query('GRANT UPDATE (result) ON "ErpTransferRun" TO orbit_app');
  await migrator.query('GRANT UPDATE (options) ON "ErpTransferTemplate" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT ON "PricingChangeSet" TO orbit_app');
  await migrator.query('GRANT UPDATE (version, cursor, phase, results, runs) ON "PricingChangeSet" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT ON "SalesCostWatch" TO orbit_app');
  await migrator.query('GRANT UPDATE (version, enabled, configuration, "configuredBy", reason, "configuredAt", "requestId", "requestHash", baseline, "lastCheckedAt", "lastIssue", "nextCheckAt") ON "SalesCostWatch" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT ON "SalesCostProposal" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT,UPDATE("lastNumber") ON "SalesOrderDraftCounter" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "SalesDeliveryFollowup" TO orbit_app');
  await migrator.query('GRANT UPDATE ("jobId",attempt,status,"errorCode",draft,"updatedAt") ON "SalesDeliveryFollowup" TO orbit_app');
  await migrator.query(
    'GRANT SELECT,INSERT ON "SalesInvoiceAllocation","SalesServiceProof","SalesImmediateSale","SalesInvoiceCorrection" TO orbit_app',
  );
  await migrator.query('GRANT SELECT ON "SalesInvoiceSourceFinding" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "SalesInvoiceDraft" TO orbit_app');
  await migrator.query('GRANT UPDATE (version,status,snapshot,"updatedAt","issuedInvoiceId","issueRequestId","issueRequestHash") ON "SalesInvoiceDraft" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "LogisticsShipmentBatch" TO orbit_app');
  await migrator.query('GRANT UPDATE (entries,"updatedAt") ON "LogisticsShipmentBatch" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT ON "SalesReservationPolicy", "SalesReservationBinding", "SalesReservationAction" TO orbit_app');
  await migrator.query('GRANT UPDATE (active) ON "SalesReservationPolicy" TO orbit_app');
  await migrator.query(`GRANT UPDATE ("expiresAt", "nextCheckAt", "noticeSentAt", remaining, "expiredQuantity", "reallocationPending",
    "releaseSignalId", "nativeRevision", version, status, reason, "closedAt") ON "SalesReservationBinding" TO orbit_app`);
  await migrator.query('GRANT SELECT,INSERT ON "SalesOrderReviewRule","SalesOrderReview","SalesOrderReviewDecision","SalesOrderReviewHold" TO orbit_app');
  await migrator.query('GRANT UPDATE (state) ON "SalesOrderReviewRule" TO orbit_app');
  await migrator.query('GRANT UPDATE ("orderId","orderVersion","actorId","sourceRevision","payloadHash",source,"normalizedInput","paymentEvidence",submitted,status,version,result,"jobId","stockItemIds","retryAt","updatedAt") ON "SalesOrderReview" TO orbit_app');
  await migrator.query('GRANT UPDATE (version,active,reason,"updatedBy","updatedAt") ON "SalesOrderReviewHold" TO orbit_app');
  // WF.06 publications, attempts and conflicts are append-only for the application.
  await migrator.query(`DO $$ BEGIN
    IF to_regclass('public."ErpWorkflowDefinition"') IS NOT NULL THEN
      GRANT SELECT,INSERT ON "ErpWorkflowDefinition","ErpWorkflowVersion","ErpWorkflowRun","ErpWorkflowStep",
        "ErpWorkflowAttempt","ErpWorkflowConflict","ErpWorkflowReadiness" TO orbit_app;
      GRANT UPDATE (name,"draftConfig",version,"activeVersionId","updatedAt") ON "ErpWorkflowDefinition" TO orbit_app;
      GRANT UPDATE (state,refs,cursor,revision,"jobId","errorCode","updatedAt","finishedAt") ON "ErpWorkflowRun" TO orbit_app;
      GRANT UPDATE (state,"effectKey",attempt,result,"errorCode","approvalHash","approvedBy","approvedAt","updatedAt")
        ON "ErpWorkflowStep" TO orbit_app;
      GRANT UPDATE (epoch,ready,"snapshotKey","nextCheckAt","updatedAt") ON "ErpWorkflowReadiness" TO orbit_app;
    END IF;
  END $$`);
  await migrator.query('GRANT SELECT,INSERT ON "FinanceDeliveryBatch" TO orbit_app');
  await migrator.query('GRANT UPDATE (entries,"updatedAt") ON "FinanceDeliveryBatch" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT,UPDATE ON "FinanceSaleOffer","FinanceStockItem","FinanceSaleOrder","FinanceSaleLine","FinanceContract","FinanceContractRevision","FinanceSubscription","FinanceLicenseSeat","WorkHrGrant","WorkEmployee","WorkAttendance","WorkTimeCorrection","WorkAbsence","WorkEquipment","WorkQualityCheck","WorkQualityMeasure" TO orbit_app');
  await migrator.query('REVOKE UPDATE ON "FinanceSaleOffer", "FinanceContractRevision", "WorkTimeCorrection", "WorkQualityMeasure" FROM orbit_app');
  await migrator.query('GRANT UPDATE ("acceptedAt","acceptedBy","releasedAt","releasedBy","rejectedAt","rejectedBy") ON "FinanceSaleOffer" TO orbit_app');
  await migrator.query('GRANT UPDATE ("reminderState","remindedAt") ON "FinanceContractRevision" TO orbit_app');
  await migrator.query('GRANT UPDATE (state,"decidedBy","decidedAt") ON "WorkTimeCorrection" TO orbit_app');
  await migrator.query('GRANT UPDATE ("completedAt","completedBy","effectivenessAt","effectivenessBy","effectivenessEvidence") ON "WorkQualityMeasure" TO orbit_app');
  // Inventory owns article masters and taxonomy, with no deletion workflow for either.
  await migrator.query('GRANT SELECT,INSERT,UPDATE ON "InventoryArticle","InventoryCategory" TO orbit_app');
  await migrator.query(`DO $$
  BEGIN
    IF to_regclass('public."InventoryWarehouse"') IS NOT NULL THEN
      GRANT SELECT,INSERT,UPDATE ON "InventoryWarehouse","InventoryStockLocation" TO orbit_app;
      GRANT SELECT,INSERT,UPDATE,DELETE ON "InventoryArticleStockLocation" TO orbit_app;
    END IF;
  END $$`);
  await migrator.query(`DO $$
  BEGIN
    IF to_regclass('public."InventoryStockHold"') IS NOT NULL THEN
      GRANT SELECT,INSERT ON "InventoryStockHold" TO orbit_app;
      GRANT UPDATE (status,"closedAt") ON "InventoryStockHold" TO orbit_app;
    END IF;
  END $$`);
  await migrator.query(`DO $$
  BEGIN
    IF to_regclass('public."InventoryStockTrace"') IS NOT NULL THEN
      GRANT SELECT,INSERT ON "InventoryStockLot","InventoryStockTrace","InventoryStockTraceMovement" TO orbit_app;
      GRANT UPDATE ("onHand",reserved,"inspectionOnHand") ON "InventoryStockTrace" TO orbit_app;
      GRANT SELECT,INSERT,DELETE ON "InventoryStockTraceReservation" TO orbit_app;
      GRANT UPDATE (quantity) ON "InventoryStockTraceReservation" TO orbit_app;
    END IF;
  END $$`);
  await migrator.query(`DO $$
  BEGIN
    IF to_regclass('public."InventoryStockTransfer"') IS NOT NULL THEN
      GRANT SELECT,INSERT ON "InventoryStockTransfer","InventoryStockTransferEvent" TO orbit_app;
      GRANT UPDATE (status,dispatched,received,returned,version) ON "InventoryStockTransfer" TO orbit_app;
    END IF;
  END $$`);
  await migrator.query(`DO $$
  BEGIN
    IF to_regclass('public."InventoryStockPolicy"') IS NOT NULL THEN
      GRANT SELECT,INSERT ON "InventoryStockPolicy","InventoryReplenishmentProposal" TO orbit_app;
      GRANT UPDATE ("unitCode",minimum,"reorderPoint",maximum,"safetyStock","minimumOrder",multiple,"orderLot",
        "salesWindowDays",version,"updatedBy","updatedAt") ON "InventoryStockPolicy" TO orbit_app;
      GRANT UPDATE (status,"closedBy","closedAt","purchasingDraftId") ON "InventoryReplenishmentProposal" TO orbit_app;
    END IF;
  END $$`);
  await migrator.query(`DO $$
  BEGIN
    IF to_regclass('public."LogisticsShippingClass"') IS NOT NULL THEN
      GRANT SELECT,INSERT ON "LogisticsShippingClass","InventoryArticleLogistics" TO orbit_app;
      GRANT UPDATE (name,kind,active,version) ON "LogisticsShippingClass" TO orbit_app;
      GRANT UPDATE (inherit,"netWeightGrams","shippingWeightGrams","lengthMm","widthMm","heightMm",
        "shippingClassId","separatelyShipped",packages,version,"updatedAt","updatedBy") ON "InventoryArticleLogistics" TO orbit_app;
    END IF;
    IF to_regclass('public."LogisticsPackaging"') IS NOT NULL THEN
      GRANT SELECT,INSERT ON "LogisticsPackaging","LogisticsPackagingPreference","LogisticsShipmentPackaging" TO orbit_app;
      GRANT UPDATE (name,type,"innerLengthMm","innerWidthMm","innerHeightMm","outerLengthMm","outerWidthMm","outerHeightMm",
        "tareGrams","maxPayloadGrams","costAmount","costCurrency","compatibleServices","materialArticleId","trackMaterial",version,active)
        ON "LogisticsPackaging" TO orbit_app;
      GRANT UPDATE ("packagingId",version) ON "LogisticsPackagingPreference" TO orbit_app;
      GRANT UPDATE ("materialItemId","consumptionMovementId","returnMovementId","confirmedAt","returnedAt","confirmationKey","returnKey")
        ON "LogisticsShipmentPackaging" TO orbit_app;
    END IF;

    IF to_regclass('public."LogisticsShipmentMethod"') IS NOT NULL THEN
      GRANT SELECT, INSERT ON "LogisticsCarrier", "LogisticsSenderProfile", "LogisticsCarrierAccount", "LogisticsShippingMethod", "LogisticsShipmentMethod" TO orbit_app;
      GRANT UPDATE ("name", "active", "version", "logoFileId", "trackingUrlTemplate") ON "LogisticsCarrier" TO orbit_app;
      GRANT UPDATE ("name", "active", "version", "address") ON "LogisticsSenderProfile" TO orbit_app;
      GRANT UPDATE ("name", "active", "version", "carrierId", "customerNumber", "contractReference", "connectionId", "environment", "productCodes", "capabilities") ON "LogisticsCarrierAccount" TO orbit_app;
      GRANT UPDATE ("name", "active", "version", "type", "accountId", "senderProfileId", "productCode", "baseAmount", "baseCurrency", "taxClassId", "transitDays", "insuranceText", "trackingRequired", "weightRequired", "mailEnabled", "labelFormat", "defaultPackagingId") ON "LogisticsShippingMethod" TO orbit_app;
      GRANT UPDATE ("dispatchKey", "dispatchedAt") ON "LogisticsShipmentMethod" TO orbit_app;
    END IF;
    IF to_regclass('public."LogisticsShipmentTariff"') IS NOT NULL THEN
      GRANT SELECT, INSERT ON "LogisticsShippingZone", "LogisticsShippingRule", "LogisticsShippingRuleRevision", "LogisticsShipmentTariff" TO orbit_app;
      GRANT SELECT, INSERT ON "LogisticsShippingProfile", "LogisticsShippingProfileRevision", "LogisticsShippingProfileBinding" TO orbit_app;
      GRANT UPDATE ("draft", "version") ON "LogisticsShippingProfile" TO orbit_app;
      GRANT UPDATE ("profileId") ON "LogisticsShippingProfileBinding" TO orbit_app;
      GRANT DELETE ON "LogisticsShippingProfileBinding" TO orbit_app;
      GRANT UPDATE (name, countries, active, version) ON "LogisticsShippingZone" TO orbit_app;
    END IF;
    IF to_regclass('public."InventoryCountSession"') IS NOT NULL THEN
      GRANT SELECT,INSERT ON "InventoryCountSession","InventoryCountLine","InventoryCountEvent" TO orbit_app;
      GRANT UPDATE (status,version,round,"countedAsOf","assigneeId") ON "InventoryCountSession" TO orbit_app;
      GRANT UPDATE ("observedOnHand","observedInspectionOnHand","movementId") ON "InventoryCountLine" TO orbit_app;
    END IF;
  END $$`);
  // Variant image mappings and exclusions are immutable references; replacing
  // a mapping removes its old links and inserts its new links.
  await migrator.query(
    'GRANT SELECT,INSERT,DELETE ON "InventoryVariantOptionImage","InventoryVariantMediaExclusion","InventoryVariantMediaPreference","InventoryVariantMediaGroupPreference" TO orbit_app',
  );
  // Variant inheritance views run as the scoped application role.
  await migrator.query('GRANT SELECT,INSERT ON "InventorySetDefinition","InventorySetVersion","InventorySetComponent" TO orbit_app');
  await migrator.query('GRANT UPDATE (revision,description,"validFrom","validUntil","updatedAt","updatedBy","activatedAt","activatedBy") ON "InventorySetVersion" TO orbit_app');
  await migrator.query('GRANT DELETE ON "InventorySetComponent" TO orbit_app');
  await migrator.query('GRANT SELECT ON "InventoryEffectiveArticleMaster","InventoryEffectiveArticleCategory","InventoryEffectiveArticleTag" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT,DELETE ON "InventoryVariantGroupCategory","InventoryVariantGroupTag","InventoryVariantCategoryExclusion","InventoryVariantTagExclusion" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "InventoryVariantMaster","InventoryVariantMasterPolicy" TO orbit_app');
  await migrator.query('GRANT UPDATE ("manufacturerId","brandId","itemGroupId","originCountry","customsCode","customsSystem") ON "InventoryVariantMaster" TO orbit_app');
  await migrator.query('GRANT UPDATE ("emptyFields","withoutGroupCategories","withoutGroupTags") ON "InventoryVariantMasterPolicy" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "InventoryArticleRelation","InventoryArticleRelationPolicy" TO orbit_app');
  await migrator.query('GRANT UPDATE (active,note,"sortOrder",version,"updatedAt","updatedBy") ON "InventoryArticleRelation" TO orbit_app');
  await migrator.query('GRANT UPDATE ("replaceKinds") ON "InventoryArticleRelationPolicy" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT,DELETE ON "InventoryArticleRelationExclusion" TO orbit_app');
  await migrator.query('GRANT SELECT ON "InventoryEffectiveArticleRelation" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "InventoryProductSafety","InventoryProductSafetyRevision","InventorySafetyWarningRevision","InventoryProductDeclaration","InventoryProductDeclarationArticle","InventorySafetyProfile" TO orbit_app');
  await migrator.query('GRANT UPDATE (model,"partnerId","addressId","contactId","responsibleRole","responsibleReason","responsibleFrom","responsibleUntil","warningState","warningReason","ceState","ceReason","ceMarking","updatedAt","updatedBy") ON "InventoryProductSafety" TO orbit_app');
  await migrator.query('GRANT UPDATE ("archivedAt","archivedBy") ON "InventoryProductDeclaration" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "InventoryWeeeRegistration","InventoryWeeeRegistrationRevision","InventoryEnergyScheme","InventoryRegulatoryArticleRevision","InventoryRegulatoryWeeeCoverage","InventoryRegulatoryTechnicalEvidence" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "InventoryCountryRuleRevision","InventoryRecallRevision","InventoryRecallArticle","InventoryProductOperationCheck" TO orbit_app');
  // Media versions are append-only and their scoped references are permanent.
  await migrator.query(
    'GRANT SELECT,INSERT ON "InventoryMediaAsset","InventoryMediaVersion","InventoryMediaAssignment","InventoryMediaRelease" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("currentVersionId") ON "InventoryMediaAsset" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("role","sortOrder","main","visibility","metadata","version","detachedAt","updatedAt","posterAssetId","posterVersionId") ON "InventoryMediaAssignment" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("revokedBy","revokedAt") ON "InventoryMediaRelease" TO orbit_app',
  );
  // Localized fields share the master record's optimistic version. The
  // business role can clear fields but cannot reassign localized rows.
  await migrator.query(
    'GRANT SELECT,INSERT ON "InventoryArticleContent","InventoryCategoryContent" TO orbit_app',
  );
  await migrator.query(
    'GRANT SELECT,INSERT ON "InventoryVariantGroupContent" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("shortDescription","longDescription","technicalDescription","salesDescription","purchaseDescription","name","internalDescription","keywords","seoTitle","seoDescription","nameTerms","keywordTerms","version") ON "InventoryVariantGroupContent" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("name","shortDescription","longDescription","technicalDescription","salesDescription","purchaseDescription","internalDescription","keywords","seoTitle","seoDescription","slug","searchTerms") ON "InventoryArticleContent" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("name","shortDescription","longDescription","seoTitle","seoDescription","slug") ON "InventoryCategoryContent" TO orbit_app',
  );
  // ERP tax classes retain their scoped code even when archived. Applied
  // document rates and immutable country rate versions are separate.
  await migrator.query('GRANT SELECT,INSERT ON "ErpTaxClass","ErpTaxClassRate" TO orbit_app');
  await migrator.query(
    'GRANT UPDATE ("name","active","version","updatedAt","pricePreviewTaxBasisPoints") ON "ErpTaxClass" TO orbit_app',
  );
  await migrator.query('GRANT SELECT,INSERT,DELETE ON "InventoryArticleCategory" TO orbit_app');
  await migrator.query('GRANT UPDATE ("isPrimary") ON "InventoryArticleCategory" TO orbit_app');
  await migrator.query(
    'GRANT SELECT,INSERT,UPDATE,DELETE ON "InventoryUnit","InventoryArticleUnit","InventoryArticleIdentifier" TO orbit_app',
  );
  await migrator.query('GRANT SELECT,INSERT ON "SalesCrossBorderEvidence" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "FinancePartyNumber","FinancePartyNumberCounter" TO orbit_app');
  await migrator.query('GRANT UPDATE ("lastNumber") ON "FinancePartyNumberCounter" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "FinancePaymentCondition" TO orbit_app');
  await migrator.query(
    'GRANT UPDATE ("name","validFrom","validUntil","dueDays","discountDays","discountBasisPoints","installments","version","updatedAt","archivedAt") ON "FinancePaymentCondition" TO orbit_app',
  );
  await migrator.query('GRANT SELECT,INSERT ON "PurchasingDeliveryTerm" TO orbit_app');
  await migrator.query('GRANT UPDATE ("name","terms","version","active") ON "PurchasingDeliveryTerm" TO orbit_app');
  await migrator.query(
    'GRANT SELECT,INSERT ON "PurchasingSupplier","PurchasingSupplierGroup","PurchasingSupplierNumber" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("legacyNumber","ownCustomerNumber","legalForm","website","defaultLeadTimeDays","defaultPaymentMethodId","defaultPaymentTermId","defaultPurchaseCurrency","defaultDeliveryTermId","deliveryWeekdayMask","agreementRevisionId","agreementValidFrom","agreementValidUntil","groupId","active","version","dropshipEnabled","dropshipCountries","dropshipFeeNetMicros","dropshipFeeCurrency","orderMinimumCurrency","minimumOrderNetMicros","smallOrderSurchargeNetMicros","freightCurrency","freightNetMicros","freeFreightMinimumNetMicros") ON "PurchasingSupplier" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("name","active","version") ON "PurchasingSupplierGroup" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("lastNumber","formatPrefix","formatWidth","formatVersion") ON "PurchasingSupplierNumber" TO orbit_app',
  );
  await migrator.query(
    'GRANT SELECT,INSERT ON "SalesCustomerProfile","SalesCustomerGroup","SalesCustomerNumber","SalesTerritory" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("legacyNumber","customerSince","legalForm","industry","website","registryNumber","registryCountry","registryAuthority","defaultBusinessType","defaultCurrency","defaultPaymentMethodId","defaultPaymentTermId","groupId","assignedEmployeeUserId","territoryId","deliveryTerms","dispatchInstructions","active","version") ON "SalesCustomerProfile" TO orbit_app',
  );
  await migrator.query('GRANT UPDATE ("name","active","version") ON "SalesTerritory" TO orbit_app');
  await migrator.query(
    'GRANT UPDATE ("name","description","active","version") ON "SalesCustomerGroup" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("lastNumber","formatPrefix","formatWidth","formatVersion") ON "SalesCustomerNumber" TO orbit_app',
  );
  await migrator.query('GRANT SELECT,INSERT ON "PurchasingSupplierSource" TO orbit_app');
  await migrator.query(
    'GRANT UPDATE ("supplierSku","supplierSkuNormalized","supplierLabel","leadTimeDays","productUrl","packagingUnitCode","active","preferred","version","dropshipEnabled","dropshipCountries") ON "PurchasingSupplierSource" TO orbit_app',
  );
  await migrator.query('GRANT SELECT,INSERT ON "PurchasingSourcePrice" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "PurchasingPriceListEdition","PurchasingPriceListEntry" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "PurchasingOrderDraft","PurchasingOrderDraftLine" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "PurchasingOrderNumber","PurchasingOrder","PurchasingOrderLine","PurchasingReceipt","PurchasingReceiptLine" TO orbit_app');
  await migrator.query('GRANT UPDATE ("lastNumber") ON "PurchasingOrderNumber" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "PurchasingOrderCancellation","PurchasingOrderCancellationLine" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "PurchasingSupplierReturn","PurchasingSupplierReturnLine" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "PurchasingManualCostRevision" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "PurchasingReplacement","PurchasingReplacementReceipt" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "PurchasingImportBatch","PurchasingImportBatchRow","PurchasingImportDecision","PurchasingImportApplication" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "PurchasingStockPolicy","PurchasingStockObservationBatch","PurchasingStockObservation" TO orbit_app');
  await migrator.query('GRANT UPDATE ("maxAgeMinutes") ON "PurchasingStockPolicy" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "PurchasingSupplierFeedProfile" TO orbit_app');
  await migrator.query('GRANT UPDATE ("fileId","version",enabled,"intervalMinutes",config,"configuredBy","updatedAt","nextFetchAt") ON "PurchasingSupplierFeedProfile" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "CrmPartnerTaxIdentifiers","SalesOfferDeliveryDetails" TO orbit_app');
  await migrator.query('GRANT UPDATE ("vatCountryCode","vatNumber","nationalCountryCode","nationalTaxNumber","version") ON "CrmPartnerTaxIdentifiers" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT ON "CrmPartnerNote" TO orbit_app');
  await migrator.query('GRANT UPDATE ("body","redactedAt") ON "CrmPartnerNote" TO orbit_app');
  // AP01.3 keeps stable manufacturer/brand records and limits address and
  // document mutations to their owning API. Product binary contents stay in Files.
  await migrator.query(
    'GRANT SELECT,INSERT ON "InventoryManufacturer","InventoryBrand" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("displayName","website","description","active","responsibleUserId","logoFileId","version","updatedAt") ON "InventoryManufacturer" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("name","ownerPartnerId","logoFileId","website","description","active","version","updatedAt") ON "InventoryBrand" TO orbit_app',
  );
  await migrator.query(
    'GRANT SELECT,INSERT,DELETE ON "BusinessPartnerAddress","BusinessPartnerContact","InventoryManufacturerBrand","InventoryManufacturerDocument" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("kind","street","houseNumber","extra","postalCode","city","region","countryCode","label","isDefault") ON "BusinessPartnerAddress" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("kind","name","department","jobTitle","email","phone","preferred","salutation","title","firstName","lastName","mobile","preferredChannel") ON "BusinessPartnerContact" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("kind","label","validFrom","validUntil","version","updatedAt") ON "InventoryManufacturerDocument" TO orbit_app',
  );
  // Classification masters are archived. Their identity and version metadata
  // are database-managed. Only typed article assignments are removable.
  await migrator.query(
    'GRANT SELECT,INSERT ON "InventoryItemGroup","ErpTag" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("groupNumber","name","description","active","sortOrder") ON "InventoryItemGroup" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("name","color","description","active") ON "ErpTag" TO orbit_app',
  );
  await migrator.query(
    'GRANT SELECT,INSERT,DELETE ON "InventoryArticleTag" TO orbit_app',
  );
  // Technical attribute masters keep stable codes. Actual values and category
  // assignments can be cleared, including dependent option selections.
  await migrator.query(
    'GRANT SELECT,INSERT ON "InventoryAttributeGroup","InventoryAttributeDefinition","InventoryAttributeOption" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("name","description","translations","sortOrder","active","version","updatedAt") ON "InventoryAttributeGroup" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("name","description","translations","sortOrder","active","version","updatedAt","groupId","kind","unitCode","translatable","filterable","variantAxis","minNumeric","maxNumeric","precision","maxLength","minOptions","maxOptions","defaultValue") ON "InventoryAttributeDefinition" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("name","description","translations","sortOrder","active","version","updatedAt","color") ON "InventoryAttributeOption" TO orbit_app',
  );
  await migrator.query(
    'GRANT SELECT,INSERT,DELETE ON "InventoryCategoryAttribute","InventoryArticleAttribute","InventoryArticleAttributeOption" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("required","inherit","sortOrder","defaultValue") ON "InventoryCategoryAttribute" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("textValue","numericValue","booleanValue","unitCode","translations","version","updatedAt") ON "InventoryArticleAttribute" TO orbit_app',
  );
  await migrator.query(
    'GRANT SELECT,INSERT,DELETE ON "InventoryVariantGroupAttribute","InventoryVariantGroupAttributeOption","InventoryVariantAttributeEmpty" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("textValue","numericValue","booleanValue","unitCode","translations","version","updatedAt") ON "InventoryVariantGroupAttribute" TO orbit_app',
  );
  // Variant groups are archived without changing axis or member identities.
  await migrator.query(
    'GRANT SELECT,INSERT ON "InventoryVariantGroup","InventoryVariant" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("name","active","version","updatedAt") ON "InventoryVariantGroup" TO orbit_app',
  );
  await migrator.query('GRANT SELECT,INSERT,UPDATE,DELETE ON "ProjectListPreference" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT ON "StudioLayout" TO orbit_app');
  await migrator.query('GRANT UPDATE ("revision") ON "StudioLayout" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT, DELETE ON "StudioLayoutRevision" TO orbit_app');
  await migrator.query('GRANT UPDATE ("status") ON "StudioLayoutRevision" TO orbit_app');
  await migrator.query(
    'GRANT SELECT, INSERT ON "StudioProfile","StudioProfileRevision","StudioProfileLayoutReference","StudioOrganizationTemplate" TO orbit_app',
  );
  await migrator.query(
    'GRANT UPDATE ("revision","draftRevision","publishedRevision","updatedAt","archivedAt") ON "StudioProfile" TO orbit_app',
  );
  // Finance records (spec §4): no DELETE for the business role, so posted
  // entries, their documents and payments cannot be removed; project
  // deletion still cascades. Triggers keep posted lines and entries fixed.
  const financeRecords = [
    "FinanceJournalEntry",
    "FinanceJournalLine",
    "FinanceEntryCounter",
    "FinanceDocument",
    "FinanceDocumentRevision",
    "FinanceInvoice",
    "FinanceInvoiceLine",
    "FinancePayment",
    "FinancePaymentAllocation",
    "FinanceExport",
  ];
  await migrator.query(
    `GRANT SELECT,INSERT,UPDATE ON ${financeRecords.map(identifier).join(",")} TO orbit_app`,
  );
  await migrator.query('GRANT SELECT,UPDATE ON "Project" TO orbit_app');
  // Clearing the profile keeps its version; project deletion still cascades.
  await migrator.query(
    'GRANT SELECT,INSERT,UPDATE ON "ProjectCompanyData" TO orbit_app',
  );
  // Module activation (WP1.4): disabling keeps the row, so no DELETE.
  await migrator.query(
    'GRANT SELECT,INSERT,UPDATE ON "ProjectModule" TO orbit_app',
  );
  await migrator.query('GRANT SELECT,INSERT ON "AuditEvent" TO orbit_app');
  // ADR 0016: links are removed softly, so no DELETE; events are
  // append-only and only deleted by retention.
  await migrator.query(
    'GRANT SELECT,INSERT,UPDATE ON "ObjectLink" TO orbit_app',
  );
  await migrator.query(
    'GRANT SELECT,INSERT,DELETE ON "DomainEvent" TO orbit_app',
  );
  // The pinned file, document and number are immutable for the app role.
  await migrator.query(
    'GRANT SELECT, INSERT ON "WorkCountChange" TO orbit_app',
  );
  await migrator.query('GRANT SELECT,INSERT,UPDATE (released) ON "ClientDocumentVersion" TO orbit_app');
  // Task history: append-only; deleting a task still cascades.
  await migrator.query('GRANT SELECT,INSERT ON "WorkEvent" TO orbit_app');
  // ADR 0028: an image provenance record describes one byte version and is
  // never changed or removed; project deletion still cascades.
  await migrator.query('GRANT SELECT,INSERT ON "ImageProvenance" TO orbit_app');
  // Content module (ADR 0029, CH1.6). Entries may be deleted only while never
  // published (trigger); site assignments come and go. Authors, assets, terms,
  // sites, drafts, publications and redirects are archived or closed, never
  // deleted; revisions and publication attempts are insert-only. Project
  // deletion still cascades.
  await migrator.query('GRANT SELECT,INSERT,UPDATE,DELETE ON "CmsEntry","CmsEntrySite" TO orbit_app');
  await migrator.query(
    'GRANT SELECT,INSERT,UPDATE ON "CmsAuthor","CmsAsset","CmsTaxonomyTerm","CmsSite","CmsDraft","CmsPublication","CmsRedirect" TO orbit_app',
  );
  await migrator.query('GRANT SELECT,INSERT ON "CmsRevision","CmsPublicationAttempt" TO orbit_app');
  // CH1.3: webhook endpoints are disabled, not deleted; deliveries go by retention.
  await migrator.query('GRANT SELECT,INSERT,UPDATE ON "WebhookEndpoint" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT,UPDATE,DELETE ON "WebhookDelivery" TO orbit_app');
  // AP06.02: Commerce administrative records are retained. The feed and
  // synchronization artifacts only allow deletion for bounded retention.
  await migrator.query(`GRANT SELECT, INSERT, UPDATE ON
    "CommerceInstallation","CommercePlatformAccount","CommerceChannel","CommerceKeyBinding",
    "CommerceKeyChannelGrant","CommerceDiscoveryProposal","CommerceInboxReceipt","CommerceSyncState"
    TO orbit_app`);
  await migrator.query(`GRANT SELECT, INSERT, DELETE ON
    "CommerceChannelChange","CommerceSyncSnapshot","CommerceSyncCursor" TO orbit_app`);
  await migrator.query('GRANT SELECT, INSERT, DELETE ON "CommerceSyncSnapshotEntry" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT, UPDATE ON "CommerceArticleAssignment", "CommerceListing" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT, UPDATE, DELETE ON "CommerceCatalogProjection" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT, DELETE ON "CommerceCatalogDirty" TO orbit_app');
  await migrator.query(`GRANT SELECT, INSERT, UPDATE ON
    "CommerceContentPolicy", "CommerceContentOverride", "CommerceTaxonomyReport", "CommerceTaxonomyMapping",
    "CommerceChannelMediaRelease" TO orbit_app`);
  await migrator.query('GRANT SELECT, INSERT ON "CommerceContentApproval" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT, UPDATE ON "CommercePriceProfile", "CommercePriceTarget" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT, DELETE ON "CommercePriceDirty" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT ON "CommercePriceRelease" TO orbit_app');
  await migrator.query(
    'GRANT SELECT, INSERT ON "InventoryChannelAllocation", "InventoryChannelAllocationLine", "InventoryCountConflict" TO orbit_app',
  );
  await migrator.query('GRANT UPDATE ("resolvedAt") ON "InventoryCountConflict" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT ON "CommerceStockRule" TO orbit_app');
  await migrator.query('GRANT UPDATE (policy, revision, "updatedAt") ON "CommerceStockRule" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT ON "InventoryChannelStockReceipt" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT ON "InventoryChannelHandoff" TO orbit_app');
  await migrator.query('GRANT UPDATE (revision, "consumptionSequence", "publicationSequence", "consumedQuantity", "releasedQuantity", "transferredQuantity", "observedQuantity", "publicationClosedThrough", "pendingReconciliation") ON "InventoryChannelAllocation" TO orbit_app');
  await migrator.query('GRANT UPDATE ("consumedQuantity", "releasedQuantity", "transferredQuantity", "expiryNotifiedAt") ON "InventoryChannelAllocationLine" TO orbit_app');
  await migrator.query(`REVOKE UPDATE ON "CommerceOrderPolicy", "CommerceOrderMapping", "CommerceCustomerIdentity", "CommerceOrderImport" FROM orbit_app`);
  await migrator.query(`GRANT SELECT, INSERT ON
    "CommerceOrderPolicy", "CommerceOrderMapping", "CommerceCustomerIdentity", "CommerceOrderImport"
    TO orbit_app`);
  await migrator.query('GRANT UPDATE (policy, version) ON "CommerceOrderPolicy" TO orbit_app');
  await migrator.query('GRANT UPDATE ("targetId", version) ON "CommerceOrderMapping" TO orbit_app');
  await migrator.query('GRANT UPDATE ("customerId", version) ON "CommerceCustomerIdentity" TO orbit_app');
  await migrator.query(`GRANT UPDATE ("currentReceiptId", "externalOrderNumber", "orderId", "reviewId", "draftVersion", "customerId", "handoffAt")
    ON "CommerceOrderImport" TO orbit_app`);
  await migrator.query('GRANT SELECT, INSERT ON "CommerceLifecycleEvent", "CommerceLifecycleEffect", "CommerceMethodRevision" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT, DELETE ON "CommerceLifecycleProjection" TO orbit_app');
  await migrator.query('GRANT UPDATE (digest) ON "CommerceLifecycleProjection" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT, DELETE ON "CommerceLifecycleDirty" TO orbit_app');
  await migrator.query('GRANT SELECT, INSERT ON "CommerceOrderImportRevision", "CommerceOrderLineLink" TO orbit_app');
  // CH1.2: stored v1 answers are written once and removed by retention.
  await migrator.query('GRANT SELECT,INSERT,DELETE ON "ApiIdempotencyKey" TO orbit_app');
  // ADR 0017: applied plans, handoffs and coding work orders stay as the
  // record of what the PM proposed and dispatched; project deletion still
  // cascades.
  await migrator.query(
    'GRANT SELECT,INSERT,UPDATE ON "WorkPlanProposal","WorkCodingRun","WorkHandoff" TO orbit_app',
  );
  // ADR 0018: reports move on a merge and are re-redacted on erasure, but
  // are deleted only with their issue; history and delivery records are
  // append-only. Retention deletes the issue, which cascades.
  await migrator.query('GRANT SELECT,INSERT,UPDATE ON "IssueReport" TO orbit_app');
  await migrator.query(
    'GRANT SELECT,INSERT ON "IssueEvent","IssueDelivery" TO orbit_app',
  );
  // ADR 0020: a publication is deleted only with its project (a post or
  // variant with publications cannot be deleted), so
  // its delivery record survives a cancel; provider call records and metric
  // snapshots are append-only and deleted only by retention.
  await migrator.query('GRANT SELECT,INSERT,UPDATE ON "SocialPublication" TO orbit_app');
  await migrator.query(
    'GRANT SELECT,INSERT,DELETE ON "SocialDeliveryAttempt","SocialMetricSnapshot" TO orbit_app',
  );
  // ADR 0025: an ad account is unlinked by status and deleted only with its
  // project, so later spend history keeps its account.
  await migrator.query('GRANT SELECT,INSERT,UPDATE ON "AdAccount" TO orbit_app');
  await migrator.query('GRANT SELECT,INSERT,UPDATE ON "SeoWebsite" TO orbit_app');
  await migrator.query('REVOKE DELETE ON "SeoCompetitor", "SeoRankTracking" FROM orbit_app');
  await migrator.query('REVOKE UPDATE ON "SeoRankObservation" FROM orbit_app');
  await migrator.query('REVOKE DELETE ON "SeoKeyword", "SeoKeywordCluster" FROM orbit_app');
  await migrator.query('REVOKE UPDATE ON "SeoKeywordMeasurement", "SeoKeywordFavorite" FROM orbit_app');
  // ADR 0014: the business role reads what a project grant allows (row-level
  // security decides which rows) and keeps the spend counters.
  await migrator.query(
    'GRANT SELECT ON "Connection","ConnectionSecret","ConnectionGrant","AiProfile","AiModelPrice","KnowledgeShare","WorkflowBinding","OrganizationAiBudget" TO orbit_app',
  );
  await migrator.query(
    'GRANT SELECT,INSERT,UPDATE ON "SpendCounter","OrganizationSpendCounter" TO orbit_app',
  );
  // System audit (ADR 0013): append-only, auth role only.
  await migrator.query('GRANT SELECT,INSERT ON "SystemAuditEvent" TO orbit_auth');
  const owned = await migrator.query(
    "SELECT 1 FROM pg_tables WHERE schemaname='public' AND tableowner=ANY($1::text[])",
    [roles.map((r) => r.name)],
  );
  if (owned.rowCount)
    throw new Error("Application/auth roles must not own tables");
  await migrator.query("COMMIT");
  const app = new Client({ connectionString: urls.app.toString() }),
    auth = new Client({ connectionString: urls.auth.toString() });
  try {
    await app.connect();
    await auth.connect();
    const matrix = await app.query(
      "SELECT current_user,has_table_privilege(current_user,'\"Entity\"','SELECT') AS business,has_table_privilege(current_user,'\"AuditEvent\"','UPDATE') AS audit_update,has_table_privilege(current_user,'\"user\"','SELECT') AS auth_read",
    );
    const r = matrix.rows[0];
    if (
      r.current_user !== "orbit_app" ||
      !r.business ||
      r.audit_update ||
      r.auth_read
    )
      throw new Error("Application role matrix verification failed");
    const authMatrix = await auth.query(
      "SELECT current_user,has_table_privilege(current_user,'\"Entity\"','SELECT') AS business,has_table_privilege(current_user,'\"user\"','SELECT') AS auth_read,has_table_privilege(current_user,'\"SystemAuditEvent\"','UPDATE') AS system_audit_update",
    );
    const a = authMatrix.rows[0];
    if (
      a.current_user !== "orbit_auth" ||
      a.business ||
      !a.auth_read ||
      a.system_audit_update
    )
      throw new Error("Authentication role matrix verification failed");
    for (const table of ["Entity", "ProjectModule"]) {
      const unscoped = await app.query(
        `SELECT count(*)::int AS count FROM ${identifier(table)}`,
      );
      if (unscoped.rows[0].count !== 0)
        throw new Error("Unscoped RLS verification failed");
    }
  } finally {
    await app.end();
    await auth.end();
  }
  console.log(
    "Migration, least-privilege grants and real-role isolation checks completed.",
  );
} catch (error) {
  try {
    await migrator.query("ROLLBACK");
  } catch {
    /* Connection may already be closed. */
  }
  console.error(
    error instanceof Error && !("code" in error)
      ? error.message
      : "Database initialization failed; raw driver details suppressed.",
  );
  process.exitCode = 1;
} finally {
  await migrator.end();
}
