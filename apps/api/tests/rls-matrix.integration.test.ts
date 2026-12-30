import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  authDb,
  closeDatabase,
  db,
  scoped,
  type DbTx,
} from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { getActiveIndex } from "../../../packages/knowledge/src/index.ts";
import { ingest } from "../src/platform/knowledge/engine.ts";
import { audit, create } from "../src/shared.ts";
import { enqueue } from "../src/modules/workflow.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);

/**
 * Every table in the public schema, by how the business role (orbit_app)
 * may reach it. A new table fails this test until it is classified here,
 * has FORCE RLS where required and the grants in scripts/db-deploy.ts.
 */
// Populated isolation and restricted-grant fixtures live in sales-operations and customer-shipping integration suites.
// HR reader policies and immutable records need domain fixtures instead of generic CRUD seeds.
const REPRESENTATIVES_TABLES = ["RepresentativeAssignmentRevision", "RepresentativeEventReceipt"];
const ADVANCE_TABLES = ["SalesAdvanceRequest", "FinanceAdvanceReceipt", "FinanceAdvanceAction", "FinanceAdvanceApplication"];
const SALES_PROCESS_TABLES = ["SalesProcessProfileRevision", "SalesOrderProcessAssignment", "SalesDiscountApprovalRule"];
const SALES_FOLLOWUP_TABLE = "SalesDeliveryFollowup";
const SHIPMENT_BATCH_TABLE = "LogisticsShipmentBatch";
const SALES_ORDER_REVIEW_TABLES = [
  "SalesOrderReview",
  "SalesOrderReviewDecision",
  "SalesOrderReviewHold",
  "SalesOrderReviewRule",
];
const SALES_RESERVATION_TABLES = ["SalesReservationAction", "SalesReservationBinding", "SalesReservationPolicy"];
const OPERATIONS_TABLES = [...SALES_RESERVATION_TABLES, ...REPRESENTATIVES_TABLES, ...ADVANCE_TABLES, ...SALES_PROCESS_TABLES, SALES_FOLLOWUP_TABLE, SHIPMENT_BATCH_TABLE, ...SALES_ORDER_REVIEW_TABLES, "FinanceRefundIntent","FinanceRefundEvent","LogisticsReturnReplacement","LogisticsReturnDisposition","LogisticsReturnDispositionLine","LogisticsReturnLine","LogisticsReturnReceipt","LogisticsReturnReceiptLine","SalesInvoiceCorrection","SalesInvoiceAllocation","SalesInvoiceDraft","SalesCrossBorderEvidence","SalesInvoiceSourceFinding","SalesImmediateSale","SalesServiceProof","SalesDeliverySource","SalesOrderRevision","SalesOrderConfirmation","FinanceDocumentHandoff","FinanceShipment","FinanceTrackingEvent","FinanceReturnCase","CustomerPortalMember","CustomerPortalGrant","FinancePaymentNotice","FinanceIssuerRelease", "FinanceSaleOffer", "FinanceStockItem", "FinanceSaleOrder", "FinanceSaleLine", "FinanceStockMovement", "FinanceDelivery", "FinanceIssuedInvoice", "FinanceContract", "FinanceContractRevision", "FinanceSubscription", "FinanceLicenseSeat", "FinanceSubscriptionPeriod", "WorkHrGrant", "WorkEmployee", "WorkAttendance", "WorkTimeCorrection", "WorkAbsence", "WorkEquipment", "WorkEquipmentEvent", "WorkInstructionRevision", "WorkQualityCheck", "WorkQualityMeasure"];
// Purchasing and AP02 records are populated by their contract-specific HTTP fixtures.
const AP02_TABLES = [
  "CrmPartnerNote", "CrmPartnerTaxIdentifiers",
  "FinancePaymentCondition", "FinancePartyNumber", "FinancePartyNumberCounter",
  "LogisticsDirectFulfillment",
  "SalesCustomerProfile", "SalesCustomerGroup", "SalesCustomerNumber", "SalesTerritory", "SalesOfferDeliveryDetails",
  "PurchasingSupplier", "PurchasingSupplierGroup", "PurchasingSupplierNumber", "PurchasingDeliveryTerm",
  "PurchasingSupplierSource", "PurchasingSourcePrice",
  "PurchasingPriceListEdition", "PurchasingPriceListEntry",
  "PurchasingManualCostRevision",
  "PurchasingOrderDraft", "PurchasingOrderDraftLine",
  "PurchasingOrderNumber", "PurchasingOrder", "PurchasingOrderLine",
  "PurchasingReceipt", "PurchasingReceiptLine",
  "PurchasingOrderCancellation", "PurchasingOrderCancellationLine",
  "PurchasingSupplierReturn", "PurchasingSupplierReturnLine",
  "PurchasingReplacement", "PurchasingReplacementReceipt",
  "PurchasingImportBatch", "PurchasingImportBatchRow", "PurchasingImportDecision",
  "PurchasingImportApplication",
  "PurchasingStockPolicy", "PurchasingStockObservationBatch", "PurchasingStockObservation",
  "PurchasingSupplierFeedProfile",
];
const SHIPPING_PROFILE_TABLES = [
  "LogisticsShippingProfile",
  "LogisticsShippingProfileRevision",
  "LogisticsShippingProfileBinding",
];
const STUDIO_TABLES = [
  "StudioLayout",
  "StudioLayoutRevision",
  "StudioProfile",
  "StudioProfileRevision",
  "StudioProfileLayoutReference",
  "StudioOrganizationTemplate",
];

const ERP_WORKFLOW_UPDATES = {
  ErpWorkflowDefinition: ["activeVersionId", "draftConfig", "name", "updatedAt", "version"],
  ErpWorkflowVersion: [],
  ErpWorkflowRun: ["cursor", "errorCode", "finishedAt", "jobId", "refs", "revision", "state", "updatedAt"],
  ErpWorkflowStep: ["approvalHash", "approvedAt", "approvedBy", "attempt", "effectKey", "errorCode", "result", "state", "updatedAt"],
  ErpWorkflowAttempt: [],
  ErpWorkflowConflict: [],
  ErpWorkflowReadiness: ["epoch", "nextCheckAt", "ready", "snapshotKey", "updatedAt"],
};
const ERP_WORKFLOW_TABLES = Object.keys(ERP_WORKFLOW_UPDATES);

const PACK_TABLES = [
  "PackWorkstation",
  "PackDevice",
  "PackStationGrant",
  "PackPilotRoute",
  "PackTask",
  "PackSession",
  "PackReceipt",
  "PackPieceShipment",
];

const PROJECT_TABLES = [
  ...PACK_TABLES,
  "SalesOrderDraftCounter",
  "SalesPriceList",
  "SalesPriceListRevision",
  "SalesPriceRule",
  "SalesPriceRuleRevision",
  "SalesPricingDraft",
  "SalesPricingDraftRevision",
  "SalesPricingPublication",
  "SalesPricingPublicationEntry",
  "SalesOfferPriceEvidence",
  "SalesArticleMarginRevision",
  "SalesVariantPricePolicyRevision",
  "PricingChangeSet",
  "SalesCostWatch",
  "SalesCostProposal",
  "AgentRun",
  "AgentSpan",
  // Agent work orders (ADR 0021).
  "AgentWorkOrder",
  "AgentScheduleSlot",
  "AgentScheduleCursor",
  "AuditEvent",
  "BudgetReservation",
  "ChunkEmbedding",
  "DocumentVersion",
  "DomainEvent",
  "Entity",
  "EntityVersion",
  "File",
  "FileBlob",
  // Image provenance (ADR 0028).
  "ImageProvenance",
  "BusinessPartnerAddress",
  "BusinessPartnerContact",
  "ErpTransferRun",
  "ErpTransferTemplate",
  "ErpTransferIdentity",
  ...ERP_WORKFLOW_TABLES,
  "InventoryArticle",
  "InventoryWarehouse",
  "InventoryStockLocation",
  "InventoryStockHold",
  "InventoryStockPolicy",
  "InventoryReplenishmentProposal",
  "InventoryCountEvent",
  "InventoryCountLine",
  "InventoryCountSession",
  "InventoryArticleLogistics",
  "LogisticsShippingClass",
  "LogisticsCarrier",
  "LogisticsCarrierAccount",
  "LogisticsSenderProfile",
  "LogisticsShippingMethod",
  "LogisticsShipmentMethod",
  "LogisticsShippingZone",
  "LogisticsShippingRule",
  "LogisticsShippingRuleRevision",
  "LogisticsShipmentTariff",
  "LogisticsPackaging",
  "LogisticsPackagingPreference",
  "LogisticsShipmentPackaging",
  "InventoryStockTransfer",
  "InventoryStockTransferEvent",
  "InventoryStockLot",
  "InventoryStockTrace",
  "InventoryStockTraceMovement",
  "InventoryStockTraceReservation",
  "SalesPickConfirmation",
  "InventoryArticleStockLocation",
  "InventorySetDefinition",
  "InventorySetVersion",
  "InventorySetComponent",
  "InventoryArticleRelation",
  "InventoryArticleRelationPolicy",
  "InventoryArticleRelationExclusion",
  "InventoryWeeeRegistration",
  "InventoryWeeeRegistrationRevision",
  "InventoryEnergyScheme",
  "InventoryRegulatoryArticleRevision",
  "InventoryRegulatoryWeeeCoverage",
  "InventoryRegulatoryTechnicalEvidence",
  "InventoryCountryRuleRevision",
  "InventoryRecallRevision",
  "InventoryRecallArticle",
  "InventoryProductOperationCheck",
  "InventoryProductSafety",
  "InventoryProductSafetyRevision",
  "InventorySafetyWarningRevision",
  "InventoryProductDeclaration",
  "InventoryProductDeclarationArticle",
  "InventorySafetyProfile",
  "InventoryArticleAttribute",
  "InventoryArticleContent",
  "InventoryArticleAttributeOption",
  "InventoryAttributeDefinition",
  "InventoryAttributeGroup",
  "InventoryAttributeOption",
  "InventoryCategoryAttribute",
  "InventoryArticleCategory",
  "InventoryArticleTag",
  "InventoryArticleIdentifier",
  "InventoryArticleUnit",
  "InventoryBrand",
  "InventoryCategory",
  "InventoryCategoryContent",
  "InventoryItemGroup",
  "ErpTag",
  "ErpTaxClass",
  "ErpTaxClassRate",
  "InventoryManufacturer",
  "InventoryManufacturerBrand",
  "InventoryManufacturerDocument",
  "InventoryMediaAsset",
  "InventoryMediaAssignment",
  "InventoryMediaRelease",
  "InventoryMediaVersion",
  "InventoryVariantMediaExclusion",
  "InventoryVariantMediaGroupPreference",
  "InventoryVariantMediaPreference",
  "InventoryVariantOptionImage",
  "InventoryUnit",
  "InventoryVariant",
  "InventoryVariantAttributeEmpty",
  "InventoryVariantGroup",
  "InventoryVariantMaster",
  "InventoryVariantGroupCategory",
  "InventoryVariantGroupTag",
  "InventoryVariantMasterPolicy",
  "InventoryVariantCategoryExclusion",
  "InventoryVariantTagExclusion",
  "InventoryVariantGroupContent",
  "InventoryVariantGroupAttribute",
  "InventoryVariantGroupAttributeOption",
  "KnowledgeChunk",
  "KnowledgeDocument",
  "KnowledgeIndex",
  "ObjectLink",
  "Outbox",
  "ProjectCompanyData",
  "ProjectMarketingProfile",
  "ProjectMarketingProfileVersion",
  "ProjectModule",
  // Support (WP5.1).
  "SupportAttachment",
  "SupportContact",
  "SupportContactIdentity",
  "SupportInbox",
  "SupportMessage",
  "SupportTicket",
  "SupportTicketCounter",
  "SupportTicketEvent",
  // Finance.
  "FinanceAccount",
  "FinanceCategory",
  "FinanceCostCenter",
  "FinanceCounterparty",
    "CrmCompany",
    "CrmContact",
    "ClientDocument",
    "ClientDocumentVersion",
  "FinanceDocument",
  "FinanceDocumentRevision",
  "FinanceEntryCounter",
  "FinanceExport",
  "FinanceFxRate",
  "FinanceInvoice",
  "FinanceInvoiceLine",
  "FinanceJournalEntry",
  "FinanceJournalLine",
  "FinanceMailbox",
  "FinancePayment",
  "FinancePaymentAllocation",
  "FinanceRecurring",
  // Project management (ADR 0016).
  "WorkAttachment",
  "WorkChecklistItem",
  "WorkComment",
  "WorkEvent",
  "WorkInitiative",
  "WorkMilestone",
  "WorkCountChange",
    "WorkMeetingSeries",
  "WorkMeetingSession",
  "WorkMeetingDecision",
  "WorkChatRoom",
  "WorkChatMessage",
  "WorkTimeEntry",
  "WorkMailIntake",
  "WorkTask",
  "WorkTaskCounter",
  "WorkTaskDependency",
  "WorkTaskWatcher",
  // AI project manager (ADR 0017).
  "WorkCodingRun",
  "WorkHandoff",
  "WorkPlanProposal",
  "WorkPmFinding",
  "WorkPmReport",
  "WorkPmState",
  // Issue center (ADR 0018).
  "Issue",
  "IssueAttachment",
  "IssueCounter",
  "IssueDelivery",
  "IssueDuplicateCandidate",
  "IssueEvent",
  "IssueExternalRef",
  "IssueReport",
  // Social module (ADR 0020).
  "SocialAccount",
  "SocialAccountThrottle",
  "SocialDeliveryAttempt",
  "SocialMediaAsset",
  "SocialMetricSnapshot",
  "SocialOAuthState",
  "SocialPost",
  "SocialPostMedia",
  "SocialPostVariant",
  "SocialProviderState",
  "SocialPublication",
  // Webmail module (ADR 0026).
  "WebmailConversion",
  "WebmailMailbox",
  "WebmailMailboxGrant",
  "WebmailSession",
  // Commerce (AP06.02).
  "CommerceInstallation",
  "CommercePlatformAccount",
  "CommerceChannel",
  "CommerceKeyBinding",
  "CommerceKeyChannelGrant",
  "CommerceDiscoveryProposal",
  "CommerceInboxReceipt",
  "CommerceSyncState",
  "CommerceChannelChange",
  "CommerceSyncSnapshot",
  "CommerceSyncSnapshotEntry",
  "CommerceSyncCursor",
  "CommerceArticleAssignment",
  "CommerceListing",
  "CommerceCatalogProjection",
  "CommerceCatalogDirty",
  "CommerceContentPolicy",
  "CommerceContentOverride",
  "CommerceTaxonomyReport",
  "CommerceTaxonomyMapping",
  "CommerceContentApproval",
  "CommercePriceProfile",
  "CommercePriceRelease",
  "CommercePriceTarget",
  "CommercePriceDirty",
  "InventoryChannelAllocation",
  "InventoryChannelAllocationLine",
  "InventoryCountConflict",
  "CommerceStockRule",
  "InventoryChannelStockReceipt",
  "InventoryChannelHandoff",
  "CommerceOrderPolicy",
  "CommerceOrderMapping",
  "CommerceLifecycleEvent",
  "CommerceMethodRevision",
  "CommerceLifecycleEffect",
  "CommerceLifecycleProjection",
  "CommerceLifecycleDirty",
  "CommerceCustomerIdentity",
  "CommerceOrderImport",
  "CommerceOrderImportRevision",
  "CommerceOrderLineLink",
  "CommerceChannelMediaRelease",
  // Stored answers of v1 writes (ADR 0029, CH1.2).
  "ApiIdempotencyKey",
  // Content module (ADR 0029, CH1.6).
  "CmsAsset",
  "CmsAuthor",
  "CmsDraft",
  "CmsEntry",
  "CmsEntrySite",
  "CmsPublication",
  "CmsPublicationAttempt",
  "CmsRedirect",
  "CmsRevision",
  "CmsSite",
  "CmsTaxonomyTerm",
  // Outbound webhooks (ADR 0029, CH1.3).
  "WebhookDelivery",
  "WebhookEndpoint",
  // Ads module (ADR 0025).
  "AdAccount",
  "AdOAuthState",
  "AdProviderThrottle",
  "AdSyncState",
  "SeoWebsite",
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
  "SeoContentBrief",
  "SeoContentBriefRevision",
  "SeoConversionGoalMapping",
  "SeoStrategyGoal",
  "SeoStrategyMeasure",
  "SeoStrategyMeasureEvent",
  "SeoStrategyAutomation",
  "SeoStrategyReport",
  "SeoGeoPrompt",
];
// Project scope plus the owner of the record (app.user_id).
const CHAT_TABLES = [
  "FinanceDeliveryBatch",
  "ChatConversation",
  "ChatMessage",
  "ChatProposal",
  "ChatRun",
  // Member notifications (WP4.7): private per member the same way.
  "Notification",
  "NotificationPreference",
  "ProjectHomeLayout",
  "ProjectListPreference",
];
// RLS for the business role, full control only for orbit_auth.
const TENANCY_TABLES = [
  "OrganizationModule",
  "OrganizationEntitlement",
  // Project API keys (ADR 0029, CH1.1): resolved by orbit_auth alone.
  "ApiKey",
  "Project",
  "ProjectMember",
  "ProjectMemberModuleRole",
  "PublicClientKey",
  "Workspace",
  "WorkspaceMember",
];
// Better Auth tables and Prisma's journal: no RLS, never granted to orbit_app.
const AUTH_ONLY_TABLES = [
  "Invitation",
  "InvitationProjectGrant",
  "McpGrant",
  "McpGrantEvent",
  "account",
  "jwks",
  "oauthAccessToken",
  "oauthClient",
  "oauthClientAssertion",
  "oauthClientResource",
  "oauthConsent",
  "oauthRefreshToken",
  "oauthResource",
  "SystemAuditEvent",
  "DeletedProjectObject",
  "session",
  "user",
  "verification",
  "twoFactor",
];
const SYSTEM_TABLES = ["_prisma_migrations"];
// Control plane with forced row-level security that the business role may
// read where a project grant allows it (ADR 0014); written by orbit_auth.
const GRANTED_READ_TABLES = [
  "AiModelPrice",
  "AiProfile",
  "Connection",
  "ConnectionGrant",
  "ConnectionSecret",
  "KnowledgeShare",
  "OrganizationAiBudget",
  "WorkflowBinding",
];
const COUNTER_TABLES = ["OrganizationSpendCounter", "SpendCounter"];
// Tenancy tables the business role must not touch at all.
const NO_APP_ACCESS = [
  "OrganizationModule",
  "OrganizationEntitlement",
  "ApiKey",
  "ProjectMember",
  "ProjectMemberModuleRole",
  "PublicClientKey",
  "Workspace",
  "WorkspaceMember",
  ...AUTH_ONLY_TABLES,
  ...SYSTEM_TABLES,
];
const SCOPED_TABLES = [...PROJECT_TABLES, ...CHAT_TABLES];
// Scoped tables the business role may not fully control, with exactly the
// privileges it has ([select, insert, update, delete]); every other scoped
// table has all four.
const RESTRICTED_GRANTS: Record<string, [boolean, boolean, boolean, boolean]> =
  {
    // Append-only audit log.
    AuditEvent: [true, true, false, false],
    PackWorkstation: [true, true, true, false],
    PackDevice: [true, true, true, false],
    PackPilotRoute: [true, true, true, false],
    PackTask: [true, true, true, false],
    PackSession: [true, true, true, false],
    PackReceipt: [true, true, false, false],
    PackPieceShipment: [true, true, false, false],
    SalesOrderDraftCounter: [true, true, false, false],
    SalesPriceList: [true, true, false, false],
    SalesPriceListRevision: [true, true, false, false],
    SalesPriceRule: [true, true, false, false],
    SalesPriceRuleRevision: [true, true, false, false],
    SalesPricingDraft: [true, true, false, false],
    SalesPricingDraftRevision: [true, true, false, false],
    SalesPricingPublication: [true, true, false, false],
    SalesPricingPublicationEntry: [true, true, false, false],
    SalesOfferPriceEvidence: [true, true, false, false],
    SalesArticleMarginRevision: [true, true, false, false],
    SalesVariantPricePolicyRevision: [true, true, false, false],
    PricingChangeSet: [true, true, false, false],
    SalesCostWatch: [true, true, false, false],
    SalesCostProposal: [true, true, false, false],
    FinanceDeliveryBatch: [true, true, false, false],
    ProjectCompanyData: [true, true, true, false],
    BusinessPartnerAddress: [true, true, false, true],
    BusinessPartnerContact: [true, true, false, true],
    ErpTransferRun: [true, true, false, false],
    ErpTransferTemplate: [true, true, false, false],
    ErpTransferIdentity: [true, true, false, false],
    ...Object.fromEntries(
      ERP_WORKFLOW_TABLES.map((table) => [table, [true, true, false, false]]),
    ),
    InventoryArticle: [true, true, true, false],
    InventoryWarehouse: [true, true, true, false],
    InventoryStockLocation: [true, true, true, false],
    InventoryStockHold: [true, true, false, false],
    InventoryStockPolicy: [true, true, false, false],
    InventoryReplenishmentProposal: [true, true, false, false],
    InventoryCountEvent: [true, true, false, false],
    InventoryCountLine: [true, true, false, false],
    InventoryCountSession: [true, true, false, false],
    InventoryArticleLogistics: [true, true, false, false],
    LogisticsShippingClass: [true, true, false, false],
    LogisticsCarrier: [true, true, false, false],
    LogisticsCarrierAccount: [true, true, false, false],
    LogisticsSenderProfile: [true, true, false, false],
    LogisticsShippingMethod: [true, true, false, false],
    LogisticsShipmentMethod: [true, true, false, false],
    LogisticsShippingZone: [true, true, false, false],
    LogisticsShippingRule: [true, true, false, false],
    LogisticsShippingRuleRevision: [true, true, false, false],
    LogisticsShipmentTariff: [true, true, false, false],
    LogisticsPackaging: [true, true, false, false],
    LogisticsPackagingPreference: [true, true, false, false],
    LogisticsShipmentPackaging: [true, true, false, false],
    InventoryStockTransfer: [true, true, false, false],
    InventoryStockTransferEvent: [true, true, false, false],
    InventoryStockLot: [true, true, false, false],
    InventoryStockTrace: [true, true, false, false],
    InventoryStockTraceMovement: [true, true, false, false],
    InventoryStockTraceReservation: [true, true, false, true],
    SalesPickConfirmation: [true, true, false, false],
    InventorySetDefinition: [true, true, false, false],
    InventorySetVersion: [true, true, false, false],
    InventorySetComponent: [true, true, false, true],
    InventoryArticleRelation: [true, true, false, false],
    InventoryArticleRelationPolicy: [true, true, false, false],
    InventoryArticleRelationExclusion: [true, true, false, true],
    InventoryWeeeRegistration: [true, true, false, false],
    InventoryWeeeRegistrationRevision: [true, true, false, false],
    InventoryEnergyScheme: [true, true, false, false],
    InventoryRegulatoryArticleRevision: [true, true, false, false],
    InventoryRegulatoryWeeeCoverage: [true, true, false, false],
    InventoryRegulatoryTechnicalEvidence: [true, true, false, false],
    InventoryCountryRuleRevision: [true, true, false, false],
    InventoryRecallRevision: [true, true, false, false],
    InventoryRecallArticle: [true, true, false, false],
    InventoryProductOperationCheck: [true, true, false, false],
    InventoryProductSafety: [true, true, false, false],
    InventoryProductSafetyRevision: [true, true, false, false],
    InventorySafetyWarningRevision: [true, true, false, false],
    InventoryProductDeclaration: [true, true, false, false],
    InventoryProductDeclarationArticle: [true, true, false, false],
    InventorySafetyProfile: [true, true, false, false],
    InventoryArticleContent: [true, true, false, false],
    InventoryArticleAttribute: [true, true, false, true],
    InventoryArticleAttributeOption: [true, true, false, true],
    InventoryAttributeDefinition: [true, true, false, false],
    InventoryAttributeGroup: [true, true, false, false],
    InventoryAttributeOption: [true, true, false, false],
    InventoryCategoryAttribute: [true, true, false, true],
    InventoryArticleCategory: [true, true, false, true],
    InventoryArticleTag: [true, true, false, true],
    InventoryItemGroup: [true, true, false, false],
    ErpTag: [true, true, false, false],
    ErpTaxClass: [true, true, false, false],
    ErpTaxClassRate: [true, true, false, false],
    InventoryBrand: [true, true, false, false],
    InventoryCategory: [true, true, true, false],
    InventoryCategoryContent: [true, true, false, false],
    InventoryManufacturer: [true, true, false, false],
    InventoryManufacturerBrand: [true, true, false, true],
    InventoryManufacturerDocument: [true, true, false, true],
    InventoryMediaAsset: [true, true, false, false],
    InventoryMediaAssignment: [true, true, false, false],
    InventoryMediaRelease: [true, true, false, false],
    InventoryMediaVersion: [true, true, false, false],
    InventoryVariantMediaExclusion: [true, true, false, true],
    InventoryVariantMediaGroupPreference: [true, true, false, true],
    InventoryVariantMediaPreference: [true, true, false, true],
    InventoryVariantOptionImage: [true, true, false, true],
    InventoryVariant: [true, true, false, false],
    InventoryVariantAttributeEmpty: [true, true, false, true],
    InventoryVariantGroup: [true, true, false, false],
    InventoryVariantMaster: [true, true, false, false],
    InventoryVariantGroupCategory: [true, true, false, true],
    InventoryVariantGroupTag: [true, true, false, true],
    InventoryVariantMasterPolicy: [true, true, false, false],
    InventoryVariantCategoryExclusion: [true, true, false, true],
    InventoryVariantTagExclusion: [true, true, false, true],
    InventoryVariantGroupContent: [true, true, false, false],
    InventoryVariantGroupAttribute: [true, true, false, true],
    InventoryVariantGroupAttributeOption: [true, true, false, true],
    // Disabling a module keeps its row (WP1.4).
    ProjectModule: [true, true, true, false],
    // ADR 0016: links are removed softly; events are append-only and
    // deleted only by retention.
    ObjectLink: [true, true, true, false],
    DomainEvent: [true, true, false, true],
    // Task history is append-only; deleting a task still cascades.
    WorkCountChange: [true, true, false, false],
    WorkEvent: [true, true, false, false],
    ClientDocumentVersion: [true, true, false, false],
    // ADR 0028: an image provenance record is immutable; project deletion
    // still cascades.
    ImageProvenance: [true, true, false, false],
    // CH1.2: a stored v1 answer is written once and removed by retention.
    ApiIdempotencyKey: [true, true, false, true],
    CommerceArticleAssignment: [true, true, true, false],
    CommerceListing: [true, true, true, false],
    CommerceContentPolicy: [true, true, true, false],
    CommerceContentOverride: [true, true, true, false],
    CommerceTaxonomyReport: [true, true, true, false],
    CommerceTaxonomyMapping: [true, true, true, false],
    CommerceContentApproval: [true, true, false, false],
    CommercePriceProfile: [true, true, true, false],
    CommercePriceRelease: [true, true, false, false],
    CommercePriceTarget: [true, true, true, false],
    CommercePriceDirty: [true, true, false, true],
    InventoryChannelAllocation: [true, true, false, false],
    InventoryChannelAllocationLine: [true, true, false, false],
    InventoryCountConflict: [true, true, false, false],
    CommerceStockRule: [true, true, false, false],
    InventoryChannelStockReceipt: [true, true, false, false],
    InventoryChannelHandoff: [true, true, false, false],
    CommerceOrderPolicy: [true, true, false, false],
    CommerceOrderMapping: [true, true, false, false],
    CommerceLifecycleEvent: [true, true, false, false],
    CommerceMethodRevision: [true, true, false, false],
    CommerceLifecycleEffect: [true, true, false, false],
    CommerceLifecycleProjection: [true, true, false, true],
    CommerceLifecycleDirty: [true, true, false, true],
    CommerceCatalogDirty: [true, true, false, true],
    CommerceCustomerIdentity: [true, true, false, false],
    CommerceOrderImport: [true, true, false, false],
    CommerceOrderImportRevision: [true, true, false, false],
    CommerceOrderLineLink: [true, true, false, false],
    CommerceChannelMediaRelease: [true, true, true, false],
    CommerceInstallation: [true, true, true, false],
    CommercePlatformAccount: [true, true, true, false],
    CommerceChannel: [true, true, true, false],
    CommerceKeyBinding: [true, true, true, false],
    CommerceKeyChannelGrant: [true, true, true, false],
    CommerceDiscoveryProposal: [true, true, true, false],
    CommerceInboxReceipt: [true, true, true, false],
    CommerceSyncState: [true, true, true, false],
    CommerceChannelChange: [true, true, false, true],
    CommerceSyncSnapshot: [true, true, false, true],
    CommerceSyncSnapshotEntry: [true, true, false, true],
    CommerceSyncCursor: [true, true, false, true],
    // CH1.6: content records are archived or closed; revisions and attempts
    // are insert-only (project deletion cascades).
    CmsAsset: [true, true, true, false],
    CmsAuthor: [true, true, true, false],
    CmsDraft: [true, true, true, false],
    CmsPublication: [true, true, true, false],
    CmsPublicationAttempt: [true, true, false, false],
    CmsRedirect: [true, true, true, false],
    CmsRevision: [true, true, false, false],
    CmsSite: [true, true, true, false],
    CmsTaxonomyTerm: [true, true, true, false],
    // CH1.3: endpoints are disabled, never deleted (project deletion cascades).
    WebhookEndpoint: [true, true, true, false],
    // ADR 0017: applied plans and coding work orders are kept.
    WorkPlanProposal: [true, true, true, false],
    WorkCodingRun: [true, true, true, false],
    WorkHandoff: [true, true, true, false],
    // ADR 0018: reports go only with their issue; history and deliveries
    // are append-only.
    IssueReport: [true, true, true, false],
    IssueEvent: [true, true, false, false],
    IssueDelivery: [true, true, false, false],
    // ADR 0020: publications go only with their project; delivery
    // attempts and metric snapshots are append-only, deleted by retention.
    SocialPublication: [true, true, true, false],
    SocialDeliveryAttempt: [true, true, false, true],
    SocialMetricSnapshot: [true, true, false, true],
    // ADR 0025: an ad account is unlinked by status and deleted only with
    // its project, so later spend history keeps its account.
    AdAccount: [true, true, true, false],
    SeoWebsite: [true, true, true, false],
    SeoKeyword: [true, true, true, false],
    SeoKeywordCluster: [true, true, true, false],
    SeoKeywordMeasurement: [true, true, false, true],
    SeoKeywordFavorite: [true, true, false, true],
    SeoCompetitor: [true, true, true, false],
    SeoRankTracking: [true, true, true, false],
    SeoRankObservation: [true, true, false, true],
    SeoContentBrief: [true, true, true, false],
    SeoContentBriefRevision: [true, true, false, false],
    SeoConversionGoalMapping: [true, true, true, false],
    SeoStrategyGoal: [true, true, true, false],
    SeoStrategyMeasure: [true, true, true, false],
    SeoStrategyMeasureEvent: [true, true, false, false],
    SeoStrategyAutomation: [true, true, true, false],
    SeoStrategyReport: [true, true, false, false],
    SeoGeoPrompt: [true, true, true, false],
    // Finance records: posted entries, their documents and payments cannot
    // be deleted (spec §4); project deletion still cascades.
    ...Object.fromEntries(
      [
        "FinanceDocument",
        "FinanceDocumentRevision",
        "FinanceEntryCounter",
        "FinanceExport",
        "FinanceInvoice",
        "FinanceInvoiceLine",
        "FinanceJournalEntry",
        "FinanceJournalLine",
        "FinancePayment",
        "FinancePaymentAllocation",
      ].map((t) => [t, [true, true, true, false] as const]),
    ),
  };

type TableInfo = {
  relname: string;
  rls: boolean;
  force: boolean;
  select: boolean;
  insert: boolean;
  update: boolean;
  delete: boolean;
};

describe.skipIf(!enabled)("Row-level security matrix (business role)", () => {
  const users: string[] = [];
  const workspaces: string[] = [];
  let tables: TableInfo[];
  // A and C share a workspace; B lives in another one.
  let a: Scope, b: Scope, c: Scope;
  // An existing row of B, so a cross-project outbox insert can fail only on RLS.
  let bEntityId: string;
  // Support inboxes and their mailboxes per project, for the same-project
  // foreign key checks.
  const inboxes = new Map<string, string>();
  const mailboxes = new Map<string, string>();
  // A finance payment account per project, for the same-project key check.
  const financeAccounts = new Map<string, string>();
  // A work initiative per project, for the same-project key check.
  const workInitiatives = new Map<string, string>();
  // An issue per project, for the same-project key check.
  const issueRows = new Map<string, string>();
  // An agent work order per project, for the same-project key check.
  const agentWorkOrders = new Map<string, string>();

  const synthetic = async () => {
    const row = await authDb.user.create({
      data: {
        id: randomUUID(),
        name: "Synthetic RLS user",
        email: `${randomUUID()}@example.invalid`,
      },
    });
    users.push(row.id);
    return row.id;
  };
  const workspace = async (owner: string) => {
    const row = await authDb.workspace.create({
      data: {
        name: "Synthetic RLS workspace",
        members: { create: { userId: owner, role: "owner" } },
      },
    });
    workspaces.push(row.id);
    return row.id;
  };
  const project = async (workspaceId: string, userId: string) => {
    const row = await authDb.project.create({
      data: { workspaceId, name: "Synthetic RLS project" },
    });
    return {
      workspaceId,
      projectId: row.id,
      userId,
      role: "owner",
    } satisfies Scope;
  };
  // A scoped transaction as the chat code runs it (chatScoped sets the user).
  const asScope = <T>(s: Scope, fn: (tx: DbTx) => Promise<T>) =>
    scoped(s.workspaceId, s.projectId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.user_id', ${s.userId}, true)`;
      return fn(tx);
    });
  const visible = (viewer: Scope, table: string, target: Scope) =>
    asScope(viewer, async (tx) => {
      const rows = await tx.$queryRawUnsafe<{ n: bigint }[]>(
        `SELECT count(*) AS n FROM "${table}" WHERE "projectId" = $1::uuid`,
        target.projectId,
      );
      return Number(rows[0]!.n);
    });
  // Runs one statement in its own scoped transaction; a denial aborts only it.
  const attempt = async (viewer: Scope, sql: string, ...params: unknown[]) => {
    try {
      return {
        count: await asScope(viewer, (tx) =>
          tx.$executeRawUnsafe(sql, ...params),
        ),
      };
    } catch (error) {
      return { error: String(error instanceof Error ? error.message : error) };
    }
  };

  async function seed(s: Scope): Promise<string> {
    return asScope(s, async (tx) => {
      await tx.salesOrderDraftCounter.create({
        data: { workspaceId: s.workspaceId, projectId: s.projectId, year: 2026, lastNumber: 1n },
      });
      const fileId = randomUUID();
      await tx.fileBlob.create({
        data: {
          key: `projects/${s.projectId}/knowledge/${fileId}`,
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          data: Buffer.from([1]),
        },
      });
      await tx.file.create({
        data: {
          id: fileId,
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          moduleId: "knowledge",
          key: `projects/${s.projectId}/knowledge/${fileId}`,
          mime: "text/plain",
          size: 1,
          sha256: "0".repeat(64),
          encryption: "aes-256-gcm/v1",
          createdBy: s.userId,
        },
      });
      // Content module (ADR 0029, CH1.6): one row in every table.
      const t = { workspaceId: s.workspaceId, projectId: s.projectId };
      const assetId = randomUUID();
      await tx.cmsAsset.create({
        data: {
          id: assetId,
          ...t,
          fileId,
          mime: "image/png",
          width: 1,
          height: 1,
          bytes: 1,
          sha256: "a".repeat(64),
          createdBy: s.userId,
        },
      });
      await tx.cmsAuthor.create({
        data: {
          id: randomUUID(),
          ...t,
          name: "RLS author",
          slug: "rls-author",
          avatarAssetId: assetId,
          createdBy: s.userId,
        },
      });
      await tx.cmsTaxonomyTerm.create({
        data: {
          id: randomUUID(),
          ...t,
          kind: "tag",
          locale: "de",
          translationGroupId: randomUUID(),
          slug: "rls",
          name: "RLS",
          createdBy: s.userId,
        },
      });
      const siteId = randomUUID();
      await tx.cmsSite.create({
        data: {
          id: siteId,
          ...t,
          name: "RLS site",
          baseUrl: "https://rls.example.invalid",
          locales: ["de"],
          defaultLocale: "de",
          createdBy: s.userId,
        },
      });
      const entryId = randomUUID();
      await tx.cmsEntry.create({
        data: {
          id: entryId,
          ...t,
          type: "article",
          locale: "de",
          translationGroupId: randomUUID(),
          slug: "rls",
          createdBy: s.userId,
        },
      });
      const doc = { schema: "orbit-doc", version: 1, blocks: [] };
      await tx.cmsDraft.create({
        data: { entryId, ...t, body: doc, updatedBy: s.userId },
      });
      const revisionId = randomUUID();
      await tx.cmsRevision.create({
        data: {
          id: revisionId,
          ...t,
          entryId,
          number: 1,
          slug: "rls",
          title: "RLS",
          excerpt: "",
          body: doc,
          fields: {},
          seo: {},
          authorIds: [],
          termIds: [],
          contentHash: "b".repeat(64),
          bodyHash: "c".repeat(64),
          wordCount: 0,
          createdBy: s.userId,
        },
      });
      await tx.cmsEntrySite.create({ data: { ...t, entryId, siteId } });
      const publicationId = randomUUID();
      await tx.cmsPublication.create({
        data: {
          id: publicationId,
          ...t,
          entryId,
          revisionId,
          siteId,
          action: "publish",
          idempotencyKey: randomUUID().replaceAll("-", "").padEnd(64, "0"),
          scheduledAt: new Date(),
          createdBy: s.userId,
        },
      });
      await tx.cmsPublicationAttempt.create({
        data: {
          id: randomUUID(),
          ...t,
          publicationId,
          step: "claim",
          outcome: "ok",
        },
      });
      await tx.cmsRedirect.create({
        data: {
          id: randomUUID(),
          ...t,
          siteId,
          fromPath: "/old/",
          toEntryId: entryId,
          code: 301,
          reason: "manual",
          createdBy: s.userId,
        },
      });
      const source = await create(tx, s, "sources", {
        name: "Synthetic RLS source",
        status: "active",
        generation: 1,
        publicUse: true,
        modelUse: true,
        authority: "official",
        maxAgeHours: 168,
        allowedOrigins: [],
        allowedPaths: ["/"],
      });
      await ingest(tx, s, {
        sourceId: source.id,
        externalId: "rls-guide",
        title: "RLS fixture",
        text: "Synthetic row-level security fixture text.",
        mimeType: "text/plain",
        language: "en",
        expectedGeneration: 1,
      });
      const index = await getActiveIndex(tx, s);
      const chunk = await tx.knowledgeChunk.findFirstOrThrow({
        where: { workspaceId: s.workspaceId, projectId: s.projectId },
      });
      const vector = `[${new Array(index.dimensions).fill(0).join(",")}]`;
      await tx.$executeRawUnsafe(
        `INSERT INTO "ChunkEmbedding" (id, "workspaceId", "projectId", "chunkId", profile, model, dimensions, "indexGeneration", vector)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7, $8, $9::vector)`,
        randomUUID(),
        s.workspaceId,
        s.projectId,
        chunk.id,
        index.profile,
        index.model,
        index.dimensions,
        index.generation,
        vector,
      );
      await audit(tx, s, "rls.seed", source.id);
      await enqueue(tx, s, "ingestion", source.id, `rls:${randomUUID()}`);
      // Object links and domain events (ADR 0016).
      await tx.objectLink.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          sourceType: "work.task",
          sourceId: randomUUID(),
          targetType: "support.ticket",
          targetId: randomUUID(),
          relation: "relates_to",
          createdByKind: "system",
        },
      });
      const eventId = randomUUID();
      await tx.domainEvent.create({
        data: {
          id: eventId,
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          type: "platform.link.created",
          subjectType: "platform.link",
          subjectId: randomUUID(),
          actorKind: "system",
          origin: "platform",
          correlationId: eventId,
        },
      });
      // A project API key (orbit_auth, CH1.1) and one stored v1 answer (CH1.2).
      const apiKey = await authDb.apiKey.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          name: "Synthetic RLS key",
          prefix: `ok_${randomUUID()
            .replace(/[^a-z]/g, "")
            .padEnd(12, "a")
            .slice(0, 12)}`,
          secretHash: "c".repeat(64),
          scopes: ["cms:delivery.read"],
          createdBy: s.userId,
        },
      });
      await tx.apiIdempotencyKey.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          apiKeyId: apiKey.id,
          key: `rls-${randomUUID()}`,
          requestHash: "d".repeat(64),
          responseStatus: 201,
          responseBody: {},
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
      // An outbound webhook endpoint and one delivery (CH1.3).
      const endpoint = await tx.webhookEndpoint.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          ownerModule: "cms",
          name: "Synthetic RLS endpoint",
          url: "https://hooks.example.invalid/orbit",
          eventTypes: ["cms.entry.published"],
          secretCipher: "x.y.z",
          createdBy: s.userId,
        },
      });
      await tx.webhookDelivery.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          endpointId: endpoint.id,
          eventId: `evt_${randomUUID().replaceAll("-", "")}`,
          eventType: "cms.entry.published",
          payload: {},
        },
      });
      // Image provenance (ADR 0028).
      await tx.imageProvenance.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          sha256: "a".repeat(64),
          origin: "original_upload",
          labelState: "not_required",
          subjectModule: "platform",
          subjectKind: "rls",
          subjectId: "rls",
          createdBy: s.userId,
        },
      });
      await tx.budgetReservation.create({
        data: {
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          key: `rls:${randomUUID()}`,
          amountMicros: 1n,
          category: "rls_test",
          state: "released",
        },
      });
      const runId = randomUUID();
      await tx.agentRun.create({
        data: {
          id: runId,
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          kind: "chat",
          agentName: "rls-test",
          taskClass: "chat_operator",
          status: "succeeded",
        },
      });
      await tx.agentSpan.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          runId,
          type: "model_call",
          name: "rls-test",
          status: "succeeded",
          startedAt: new Date(),
          durationMs: 1,
        },
      });
      // A root work order and one delegated child (ADR 0021).
      const rootOrder = await tx.agentWorkOrder.create({
        data: {
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          target: "agent",
          agentId: randomUUID(),
          origin: "manual",
          idempotencyKey: `rls:${randomUUID()}`,
          requestedBy: { kind: "user", userId: s.userId },
          allow: { tools: [] },
          goal: "Synthetic RLS goal",
          status: "succeeded",
          ceilingMicros: 1n,
        },
      });
      agentWorkOrders.set(s.projectId, rootOrder.id);
      await tx.agentWorkOrder.create({
        data: {
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          target: "agent",
          origin: "agent",
          idempotencyKey: `rls:${randomUUID()}`,
          requestedBy: { kind: "agent", userId: s.userId },
          allow: { tools: [] },
          parentId: rootOrder.id,
          rootId: rootOrder.id,
          depth: 1,
          goal: "Synthetic RLS child goal",
          status: "queued",
          ceilingMicros: 1n,
        },
      });
      const agent = await tx.entity.create({
        data: { workspaceId: s.workspaceId, projectId: s.projectId, kind: "agent_definitions", data: {} },
      });
      const scheduled = { workspaceId: s.workspaceId, projectId: s.projectId, agentId: agent.id, activationVersion: 1 };
      await tx.agentScheduleCursor.create({
        data: { ...scheduled, evaluatedThrough: new Date(), lastSuccessfulSweepAt: new Date() },
      });
      await tx.agentScheduleSlot.create({
        data: { ...scheduled, plannedAt: new Date(), observedAt: new Date(), timeZone: "UTC", state: "queued", workOrderId: rootOrder.id },
      });
      await tx.projectCompanyData.create({
        data: {
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          version: 1,
        },
      });
      const profile = await tx.projectMarketingProfile.create({
        data: { workspaceId: s.workspaceId, projectId: s.projectId, data: {} },
      });
      await tx.projectMarketingProfileVersion.create({
        data: {
          profileId: profile.id,
          version: 1,
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          data: {},
        },
      });
      await tx.projectModule.create({
        data: {
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          moduleId: "knowledge",
          enabled: true,
          moduleVersion: "1.0.0",
        },
      });
      const owner = {
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        userId: s.userId,
      };
      await tx.projectListPreference.create({
        data: {
          ...owner,
          listId: "inventory.articles",
          preferences: { columns: [] },
        },
      });
      const projectScope = {
        workspaceId: s.workspaceId,
        projectId: s.projectId,
      };
      const transferScope = { ...projectScope, dataset: "articles" };
      await tx.erpTransferRun.create({
        data: {
          ...transferScope,
          actorId: s.userId,
          fileHash: "synthetic",
          fingerprint: "synthetic",
          options: {},
          expiresAt: new Date("2099-01-01T00:00:00Z"),
        },
      });
      await tx.erpTransferTemplate.create({
        data: {
          ...transferScope,
          actorId: s.userId,
          name: "Synthetic transfer",
          options: {},
        },
      });
      await tx.erpTransferIdentity.create({
        data: {
          ...transferScope,
          sourceSystem: "synthetic",
          sourceId: "article",
          recordId: randomUUID(),
        },
      });
      const itemGroup = await tx.inventoryItemGroup.create({
        data: { ...projectScope, id: randomUUID(), name: "Synthetic group" },
      });
      const articleTag = await tx.erpTag.create({
        data: {
          ...projectScope,
          id: randomUUID(),
          domain: "inventory.article",
          name: "Synthetic tag",
          color: "blue",
        },
      });
      const taxClass = await tx.erpTaxClass.create({
        data: {
          ...projectScope,
          id: randomUUID(),
          code: "STANDARD",
          name: "Synthetic tax class",
        },
      });
      await tx.erpTaxClassRate.create({
        data: {
          ...projectScope, id: randomUUID(), taxClassId: taxClass.id,
          countryCode: "DE", basisPoints: 1900, effectiveFrom: new Date("2026-01-01"),
        },
      });
      const variantUnit = await tx.inventoryUnit.create({
        data: {
          ...projectScope,
          code: "piece",
          label: "Piece",
          dimension: "count",
          factorNumerator: "1",
          factorDenominator: "1",
        },
      });
      const article = await tx.inventoryArticle.create({
        data: {
          ...projectScope,
          id: randomUUID(),
          sku: "RLS",
          name: "Synthetic valve",
          unit: variantUnit.code,
          baseUnitCode: variantUnit.code,
          itemGroupId: itemGroup.id,
          taxClassId: taxClass.id,
        },
      });
      const shippingClass = await tx.logisticsShippingClass.create({
        data: { id: randomUUID(), ...projectScope, code: "STANDARD", name: "Standard", kind: "standard" },
      });
      await tx.inventoryArticleLogistics.create({
        data: { id: randomUUID(), ...projectScope, articleId: article.id, shippingClassId: shippingClass.id,
          updatedBy: s.userId, lengthMm: 200, widthMm: 100, heightMm: 50 },
      });
      const warehouse = await tx.inventoryWarehouse.create({
        data: {
          ...projectScope,
          id: randomUUID(),
          code: "RLS",
          name: "Synthetic warehouse",
        },
      });
      const binId = randomUUID();
      const bin = await tx.inventoryStockLocation.create({
        data: {
          ...projectScope,
          id: binId,
          warehouseId: warehouse.id,
          code: "RLS-BIN",
          name: "Synthetic bin",
          legacyKey: `bin:${binId}`,
        },
      });
      await tx.inventoryArticleStockLocation.create({
        data: {
          ...projectScope,
          articleId: article.id,
          locationId: bin.id,
          isDefault: true,
          pickRank: 1,
        },
      });
      const stockItem = await tx.financeStockItem.create({
        data: {
          ...projectScope,
          id: randomUUID(),
          articleId: article.id,
          sku: article.sku,
          variant: article.name,
          unit: article.unit,
          location: bin.legacyKey,
          stockLocationId: bin.id,
          onHand: 1,
          blocked: 1,
        },
      });
      const destinationBinId = randomUUID();
      const destinationBin = await tx.inventoryStockLocation.create({
        data: {
          ...projectScope, id: destinationBinId, warehouseId: warehouse.id,
          code: "RLS-TRANSFER", name: "Synthetic transfer bin", legacyKey: `bin:${destinationBinId}`,
        },
      });
      const destinationItem = await tx.financeStockItem.create({
        data: {
          ...projectScope, id: randomUUID(), articleId: article.id, sku: article.sku,
          variant: article.name, unit: article.unit, location: destinationBin.legacyKey,
          stockLocationId: destinationBin.id,
        },
      });
      const policy = await tx.inventoryStockPolicy.create({
        data: {
          ...projectScope, id: randomUUID(), articleId: article.id, warehouseId: warehouse.id,
          unitCode: article.unit, minimum: 2, reorderPoint: 4, maximum: 8, safetyStock: 1,
          minimumOrder: 2, multiple: 2, salesWindowDays: 30, updatedBy: s.userId,
        },
      });
      await tx.inventoryReplenishmentProposal.create({
        data: {
          ...projectScope, id: randomUUID(), articleId: article.id, warehouseId: warehouse.id,
          policyId: policy.id, policyVersion: policy.version, unitCode: policy.unitCode, quantity: 6,
          requestId: randomUUID(), requestHash: "a".repeat(64), snapshot: {}, createdBy: s.userId,
        },
      });
      const count = await tx.inventoryCountSession.create({
        data: {
          ...projectScope, id: randomUUID(), warehouseId: warehouse.id,
          kind: "scheduled", scheduledOn: new Date("2026-12-20"),
          assigneeId: s.userId, createdBy: s.userId, reason: "Synthetic cycle count",
          itemIds: [stockItem.id],
        },
      });
      await tx.inventoryCountSession.update({
        where: { id: count.id },
        data: { status: "counting", round: 1, version: 2, countedAsOf: new Date() },
      });
      await tx.inventoryCountConflict.create({ data: {
        ...projectScope, id: randomUUID(), sessionId: count.id, itemId: stockItem.id,
        round: 1, positionVersion: stockItem.version, observedQuantity: 0, minimumQuantity: 1,
      } });
      await tx.inventoryCountLine.create({
        data: {
          ...projectScope, id: randomUUID(), sessionId: count.id, itemId: stockItem.id,
          articleId: article.id, location: stockItem.location, round: 1,
          positionVersion: stockItem.version,
          expectedOnHand: stockItem.onHand, expectedInspectionOnHand: stockItem.inspectionOnHand,
        },
      });
      await tx.inventoryCountEvent.create({
        data: {
          ...projectScope, id: randomUUID(), sessionId: count.id, requestId: randomUUID(),
          requestHash: "fixture-count", action: "start", actorId: s.userId, payload: {},
        },
      });
      const transfer = await tx.inventoryStockTransfer.create({
        data: {
          ...projectScope, id: randomUUID(), articleId: article.id, sourceItemId: stockItem.id,
          destinationItemId: destinationItem.id, mode: "transit", quantity: 1,
          reason: "Synthetic draft transfer", createdBy: s.userId,
        },
      });
      await tx.inventoryStockTransferEvent.create({
        data: {
          ...projectScope, id: randomUUID(), transferId: transfer.id, requestId: randomUUID(),
          requestHash: "fixture-transfer", kind: "create", payload: {}, createdBy: s.userId,
        },
      });
      const hold = await tx.inventoryStockHold.create({
        data: {
          ...projectScope,
          id: randomUUID(),
          itemId: stockItem.id,
          kind: "block",
          quantity: 1,
          reference: "Synthetic restriction",
          createdBy: s.userId,
        },
      });
      await tx.financeStockMovement.create({
        data: {
          ...projectScope,
          id: randomUUID(),
          itemId: stockItem.id,
          externalKey: "fixture:rls-stock-hold",
          kind: "stock_hold",
          delta: 0,
          reservedDelta: 0,
          blockedDelta: 1,
          stockHoldId: hold.id,
          reason: "Synthetic restriction",
          requestHash: "fixture:rls-stock-hold",
        },
      });
      const tracedArticle = await tx.inventoryArticle.create({
        data: {
          ...projectScope, id: randomUUID(), sku: "RLS-TRACE", name: "Synthetic traced valve",
          unit: variantUnit.code, baseUnitCode: variantUnit.code, trackingMode: "lot",
        },
      });
      const tracedItem = await tx.financeStockItem.create({
        data: {
          ...projectScope, id: randomUUID(), articleId: tracedArticle.id, sku: tracedArticle.sku,
          variant: tracedArticle.name, unit: tracedArticle.unit, location: bin.legacyKey,
          stockLocationId: bin.id, onHand: 1, reserved: 1,
        },
      });
      const lot = await tx.inventoryStockLot.create({
        data: { ...projectScope, id: randomUUID(), articleId: tracedArticle.id, code: "RLS-LOT" },
      });
      const receipt = await tx.financeStockMovement.create({
        data: {
          ...projectScope, id: randomUUID(), itemId: tracedItem.id, externalKey: "fixture:trace-receipt",
          kind: "receipt", delta: 1, reservedDelta: 0, reason: "Synthetic traced receipt", requestHash: "fixture",
        },
      });
      const reservation = await tx.financeStockMovement.create({
        data: {
          ...projectScope, id: randomUUID(), itemId: tracedItem.id, externalKey: "fixture:trace-reservation",
          kind: "reservation", delta: 0, reservedDelta: 1, reason: "Synthetic traced Sales allocation", requestHash: "fixture",
        },
      });
      const trace = await tx.inventoryStockTrace.create({
        data: {
          ...projectScope, id: randomUUID(), articleId: tracedArticle.id, itemId: tracedItem.id,
          lotId: lot.id, receiptMovementId: receipt.id, receivedAt: receipt.createdAt, onHand: 1, reserved: 1,
        },
      });
      await tx.inventoryStockTraceMovement.createMany({
        data: [
          { ...projectScope, itemId: tracedItem.id, traceId: trace.id, movementId: receipt.id, delta: 1 },
          { ...projectScope, itemId: tracedItem.id, traceId: trace.id, movementId: reservation.id, reservedDelta: 1 },
        ],
      });
      const tracePartner = await tx.financeCounterparty.create({
        data: {
          ...projectScope, id: randomUUID(), name: "Synthetic traced customer",
          normalizedName: "synthetic traced customer",
        },
      });
      const traceCompany = await tx.crmCompany.create({
        data: {
          ...projectScope, id: randomUUID(), externalKey: "fixture:trace-company",
          name: tracePartner.name, counterpartyId: tracePartner.id,
        },
      });
      const traceOffer = await tx.financeSaleOffer.create({
        data: {
          ...projectScope, id: randomUUID(), companyId: traceCompany.id, externalKey: "fixture:trace-offer",
          revision: 1, snapshot: {},
        },
      });
      const traceOrder = await tx.financeSaleOrder.create({
        data: { ...projectScope, id: randomUUID(), externalKey: "fixture:trace-order", offerId: traceOffer.id },
      });
      await seedErpWorkflow(tx, s, traceOrder.id);
      const packaging = await tx.logisticsPackaging.create({
        data: {
          ...projectScope, id: randomUUID(), code: "RLS-BOX", name: "Synthetic carton", type: "carton",
          innerLengthMm: 200, innerWidthMm: 100, innerHeightMm: 50,
          outerLengthMm: 210, outerWidthMm: 110, outerHeightMm: 60,
          tareGrams: 50, maxPayloadGrams: 1000,
        },
      });
      await tx.logisticsPackagingPreference.create({
        data: {
          ...projectScope, id: randomUUID(), articleId: article.id,
          unitCode: variantUnit.code, packagingId: packaging.id,
        },
      });
      const shipmentDelivery = await tx.financeDelivery.create({
        data: {
          ...projectScope, id: randomUUID(), orderId: traceOrder.id, externalKey: "fixture:package-delivery",
          requestHash: "fixture-delivery", deliveredOn: new Date("2026-01-01"), lines: [],
        },
      });
      const shipment = await tx.financeShipment.create({
        data: {
          ...projectScope, id: randomUUID(), companyId: traceCompany.id, deliveryId: shipmentDelivery.id,
          externalKey: "fixture:package-shipment", requestHash: "fixture-shipment", carrier: "test",
          service: "test", providerReference: "fixture:package-shipment", parcel: {}, lines: [],
        },
      });
      const carrier = await tx.logisticsCarrier.create({
        data: { ...projectScope, id: randomUUID(), code: "RLS", name: "Synthetic carrier" },
      });
      const account = await tx.logisticsCarrierAccount.create({
        data: { ...projectScope, id: randomUUID(), code: "RLS", name: "Synthetic carrier account",
          carrierId: carrier.id, environment: "manual", productCodes: ["PARCEL"] },
      });
      const sender = await tx.logisticsSenderProfile.create({
        data: { ...projectScope, id: randomUUID(), code: "RLS", name: "Synthetic sender", address: {} },
      });
      const shippingMethod = await tx.logisticsShippingMethod.create({
        data: { ...projectScope, id: randomUUID(), code: "RLS", name: "Synthetic shipping method",
          type: "standard", accountId: account.id, senderProfileId: sender.id, productCode: "PARCEL" },
      });
      await tx.logisticsShipmentMethod.create({
        data: { ...projectScope, id: randomUUID(), shipmentId: shipment.id, methodId: shippingMethod.id,
          snapshot: {}, creationKey: "fixture:method" },
      });
      const shippingZone = await tx.logisticsShippingZone.create({
        data: { ...projectScope, id: randomUUID(), code: "RLS", name: "Synthetic zone", countries: ["DE"] },
      });
      const shippingRule = await tx.logisticsShippingRule.create({
        data: { ...projectScope, id: randomUUID(), code: "RLS" },
      });
      const shippingRevision = await tx.logisticsShippingRuleRevision.create({
        data: {
          ...projectScope, id: randomUUID(), ruleId: shippingRule.id, code: shippingRule.code,
          version: 1, name: "Synthetic rate", methodId: shippingMethod.id, zoneId: shippingZone.id,
          priority: 1, validFrom: new Date("2026-01-01"), conditions: {}, effect: { amount: "5.00" },
          createdBy: s.userId,
        },
      });
      await tx.logisticsShipmentTariff.create({
        data: {
          ...projectScope, id: randomUUID(), shipmentId: shipment.id, methodId: shippingMethod.id,
          snapshot: { revisionId: shippingRevision.id }, recordedBy: s.userId,
        },
      });
      await tx.logisticsShipmentPackaging.create({
        data: {
          ...projectScope, id: randomUUID(), shipmentId: shipment.id, packagingId: packaging.id,
          snapshot: { code: packaging.code }, selectionKey: "fixture:selection",
        },
      });
      const tracePick = await tx.salesPickConfirmation.create({
        data: {
          ...projectScope, id: randomUUID(), orderId: traceOrder.id, requestId: randomUUID(),
          requestHash: "fixture-request", previewToken: "fixture-preview", progressToken: "fixture-progress", payload: {}, confirmedBy: s.userId,
        },
      });
      await seedPacktisch(tx, s, warehouse.id, traceOrder.id, tracePick.id, shipment);
      const traceLine = await tx.financeSaleLine.create({
        data: {
          ...projectScope, id: randomUUID(), orderId: traceOrder.id, itemId: tracedItem.id,
          position: 1, quantity: 1, reserved: 1, unitNet: "0", taxBasisPoints: 0, description: "Synthetic traced item",
        },
      });
      const customer = await tx.salesCustomerProfile.create({ data: {
        ...projectScope, id: randomUUID(), partnerId: tracePartner.id, number: 707,
      } });
      await seedCommerce(tx, s, apiKey.id, stockItem, warehouse.id, {
        customerId: customer.id, orderId: traceOrder.id, lineId: traceLine.id,
      });
      await tx.inventoryStockTraceReservation.create({
        data: {
          ...projectScope, itemId: tracedItem.id, traceId: trace.id, ownerLineId: traceLine.id, quantity: 1,
        },
      });
      const set = await tx.inventoryArticle.create({
        data: {
          ...projectScope, id: randomUUID(), sku: "RLS-SET", name: "Synthetic set",
          articleType: "bundle", stockMode: "none", lifecycle: "draft", purchasingEnabled: false,
          unit: variantUnit.code, baseUnitCode: variantUnit.code,
        },
      });
      const recipe = await tx.inventorySetDefinition.create({
        data: { ...projectScope, id: randomUUID(), articleId: set.id, createdBy: s.userId },
      });
      const version = await tx.inventorySetVersion.create({
        data: {
          ...projectScope, id: randomUUID(), articleId: set.id, definitionId: recipe.id,
          version: 1, createdBy: s.userId, updatedBy: s.userId,
        },
      });
      await tx.inventorySetComponent.create({
        data: {
          ...projectScope, id: randomUUID(), articleId: article.id, setArticleId: set.id,
          versionId: version.id, quantity: "1", unitCode: variantUnit.code, baseUnitCode: variantUnit.code,
          quantityPerSet: 1, sortOrder: 0,
        },
      });
      await tx.inventoryArticleTag.create({
        data: { ...projectScope, articleId: article.id, tagId: articleTag.id },
      });
      const inventoryCategory = await tx.inventoryCategory.create({
        data: { ...projectScope, id: randomUUID(), name: "Synthetic parts" },
      });
      await tx.inventoryArticleContent.create({
        data: {
          ...projectScope,
          articleId: article.id,
          locale: "en",
          shortDescription: "Synthetic valve text",
          internalDescription: "Synthetic private text",
          slug: "synthetic-valve",
        },
      });
      await tx.inventoryCategoryContent.create({
        data: {
          ...projectScope,
          categoryId: inventoryCategory.id,
          locale: "en",
          shortDescription: "Synthetic parts text",
          slug: "synthetic-parts",
        },
      });
      await tx.inventoryArticleCategory.create({
        data: {
          ...projectScope,
          articleId: article.id,
          categoryId: inventoryCategory.id,
        },
      });
      const attributeRow = () => ({ ...projectScope, id: randomUUID() });
      const attributeGroup = await tx.inventoryAttributeGroup.create({
        data: { ...attributeRow(), code: "TECH", name: "Synthetic group" },
      });
      const attributeDefinition = await tx.inventoryAttributeDefinition.create({
        data: {
          ...attributeRow(),
          groupId: attributeGroup.id,
          code: "MATERIAL",
          name: "Synthetic material",
          kind: "multi",
        },
      });
      const attributeOption = await tx.inventoryAttributeOption.create({
        data: {
          ...attributeRow(),
          definitionId: attributeDefinition.id,
          code: "STEEL",
          name: "Steel",
        },
      });
      await tx.inventoryCategoryAttribute.create({
        data: {
          ...attributeRow(),
          categoryId: inventoryCategory.id,
          definitionId: attributeDefinition.id,
          required: true,
        },
      });
      const attributeValue = await tx.inventoryArticleAttribute.create({
        data: {
          ...attributeRow(),
          articleId: article.id,
          definitionId: attributeDefinition.id,
          kind: "multi",
        },
      });
      await tx.inventoryArticleAttributeOption.create({
        data: {
          ...projectScope,
          valueId: attributeValue.id,
          definitionId: attributeDefinition.id,
          optionId: attributeOption.id,
          kind: "multi",
        },
      });
      const variantAxis = await tx.inventoryAttributeDefinition.create({
        data: {
          ...attributeRow(),
          groupId: attributeGroup.id,
          code: "SIZE",
          name: "Synthetic size",
          kind: "single",
          variantAxis: true,
        },
      });
      const variantOption = await tx.inventoryAttributeOption.create({
        data: {
          ...attributeRow(),
          definitionId: variantAxis.id,
          code: "STANDARD",
          name: "Standard",
        },
      });
      const variantGroup = await tx.inventoryVariantGroup.create({
        data: {
          ...attributeRow(),
          code: "VALVE",
          name: "Synthetic valve family",
          baseUnitCode: variantUnit.code,
          axisIds: [variantAxis.id],
        },
      });
      await tx.inventoryVariant.create({
        data: {
          ...projectScope,
          articleId: article.id,
          groupId: variantGroup.id,
          optionIds: [variantOption.id],
        },
      });
      const imageFileId = randomUUID();
      await tx.file.create({
        data: {
          ...projectScope,
          id: imageFileId,
          moduleId: "inventory",
          key: `projects/${s.projectId}/inventory/${imageFileId}`,
          name: "Synthetic valve photo.png",
          mime: "image/png",
          size: 1,
          sha256: "0".repeat(64),
          encryption: "aes-256-gcm/v1",
          createdBy: s.userId,
        },
      });
      const imageAsset = await tx.inventoryMediaAsset.create({
        data: { ...attributeRow(), kind: "image" },
      });
      const imageVersion = await tx.inventoryMediaVersion.create({
        data: {
          ...attributeRow(),
          assetId: imageAsset.id,
          fileId: imageFileId,
          number: 1,
          label: "1",
          createdBy: s.userId,
        },
      });
      await tx.inventoryMediaAsset.update({
        where: { id: imageAsset.id },
        data: { currentVersionId: imageVersion.id },
      });
      const groupImage = await tx.inventoryMediaAssignment.create({
        data: {
          ...attributeRow(),
          kind: "image",
          role: "product",
          ownerKind: "variant-groups",
          variantGroupId: variantGroup.id,
          assetId: imageAsset.id,
        },
      });
      await tx.inventoryArticleRelation.create({ data: {
        ...attributeRow(), sourceArticleId: article.id, targetArticleId: set.id,
        kind: "accessory", createdBy: s.userId, updatedBy: s.userId,
      } });
      await tx.inventoryArticleRelationPolicy.create({ data: { ...projectScope, articleId: article.id, replaceKinds: ["up_sell"] } });
      await tx.inventoryArticleRelationExclusion.create({ data: { ...projectScope, articleId: article.id, kind: "cross_sell", targetArticleId: set.id } });
      const parentDefaults = { ...projectScope, groupId: variantGroup.id };
      const technicalHolder = await tx.financeCounterparty.create({
        data: { ...attributeRow(), name: "Synthetic Registry Partner", normalizedName: "synthetic registry partner" },
      });
      const technicalRegistration = await tx.inventoryWeeeRegistration.create({
        data: { ...attributeRow(), holderId: technicalHolder.id, market: "DE", system: "de_ear", numberKey: "DE12345678" },
      });
      await tx.inventoryWeeeRegistrationRevision.create({
        data: { ...attributeRow(), registrationId: technicalRegistration.id, revision: 1, data: { number: "DE12345678" }, recordedBy: s.userId },
      });
      const technicalScheme = await tx.inventoryEnergyScheme.create({
        data: { ...attributeRow(), productGroup: "Synthetic appliances", scale: "A–G", ruleVersion: "Fixture 1", classes: ["A", "B", "C", "D", "E", "F", "G"] },
      });
      const technicalRevision = await tx.inventoryRegulatoryArticleRevision.create({
        data: { ...attributeRow(), articleId: article.id, articleVersion: 1, energySchemeId: technicalScheme.id, data: {}, recordedBy: s.userId },
      });
      await tx.inventoryRegulatoryWeeeCoverage.create({
        data: { ...projectScope, articleRevisionId: technicalRevision.id, registrationId: technicalRegistration.id, ordinal: 0,
          market: "DE", holderId: technicalHolder.id, role: "producer", brand: "Synthetic", equipment: "Fixture" },
      });
      await tx.inventoryRegulatoryTechnicalEvidence.create({
        data: { ...projectScope, articleRevisionId: technicalRevision.id, assignmentId: groupImage.id, assetId: imageAsset.id, fileVersionId: imageVersion.id },
      });
      const childPolicy = { ...projectScope, articleId: article.id };
      await tx.inventoryCountryRuleRevision.create({
        data: { ...attributeRow(), articleId: article.id, ruleId: randomUUID(), revision: 1,
          mode: "deny", countries: ["DE"], actions: ["dispatch"], reason: "Synthetic policy", recordedBy: s.userId },
      });
      const recall = await tx.inventoryRecallRevision.create({
        data: { ...attributeRow(), recallId: randomUUID(), revision: 1, title: "Access trace", reason: "Fixture",
          effectiveAt: new Date(), status: "draft", hold: false, ownerId: s.userId, recordedBy: s.userId },
      });
      await tx.inventoryRecallArticle.create({
        data: { ...childPolicy, revisionId: recall.id },
      });
      await tx.inventoryProductOperationCheck.create({
        data: { ...attributeRow(), referenceKind: "order", referenceId: randomUUID(), action: "order",
          assessment: { decision: "allowed" }, recordedBy: s.userId, evaluatedAt: new Date() },
      });
      await tx.inventoryProductSafety.create({
        data: { ...childPolicy, updatedBy: s.userId },
      });
      await tx.inventoryProductSafetyRevision.create({
        data: { ...attributeRow(), articleId: article.id, articleVersion: 1, settings: { model: null }, recordedBy: s.userId },
      });
      await tx.inventorySafetyWarningRevision.create({
        data: { ...attributeRow(), articleId: article.id, language: "en", revision: 1, status: "draft", recordedBy: s.userId },
      });
      const declaration = await tx.inventoryProductDeclaration.create({
        data: {
          ...attributeRow(), ownerArticleId: article.id, assignmentId: groupImage.id, assetId: imageAsset.id,
          fileVersionId: imageVersion.id, reference: "Fixture access reference", recordedBy: s.userId,
        },
      });
      await tx.inventoryProductDeclarationArticle.create({
        data: { ...childPolicy, declarationId: declaration.id },
      });
      await tx.inventorySafetyProfile.create({
        data: {
          ...attributeRow(), key: "internal", label: "Fixture", version: 1, market: "DE", language: "en", channel: "internal",
          rules: ["identity"], requireGtin: false, requireModel: false, includeComponents: false, recordedBy: s.userId,
        },
      });

      const groupAttribute = await tx.inventoryVariantGroupAttribute.create({
        data: {
          ...attributeRow(), groupId: variantGroup.id,
          definitionId: attributeDefinition.id, kind: "multi",
        },
      });
      await tx.inventoryVariantGroupAttributeOption.create({
        data: {
          ...projectScope, valueId: groupAttribute.id, definitionId: attributeDefinition.id,
          optionId: attributeOption.id, kind: "multi",
        },
      });
      const suppressedDefinition = await tx.inventoryAttributeDefinition.create({
        data: {
          ...attributeRow(), groupId: attributeGroup.id,
          code: "FINISH_NOTE", name: "Synthetic finish note", kind: "text",
        },
      });
      await tx.inventoryVariantAttributeEmpty.create({
        data: { ...childPolicy, definitionId: suppressedDefinition.id },
      });
      await tx.inventoryVariantMaster.create({ data: { ...parentDefaults, itemGroupId: itemGroup.id } });
      await tx.inventoryVariantGroupContent.create({ data: { ...parentDefaults, locale: "en", shortDescription: "Shared copy" } });
      await tx.inventoryVariantGroupCategory.create({ data: { ...parentDefaults, categoryId: inventoryCategory.id, isPrimary: true } });
      await tx.inventoryVariantGroupTag.create({ data: { ...parentDefaults, tagId: articleTag.id } });
      await tx.inventoryVariantMasterPolicy.create({ data: { ...childPolicy, emptyFields: ["manufacturerId"] } });
      await tx.inventoryVariantCategoryExclusion.create({ data: { ...childPolicy, categoryId: inventoryCategory.id } });
      await tx.inventoryVariantTagExclusion.create({ data: { ...childPolicy, tagId: articleTag.id } });
      const scopedGroup = { ...projectScope, groupId: variantGroup.id };
      const childScope = { ...scopedGroup, articleId: article.id };
      await tx.inventoryVariantMediaGroupPreference.create({
        data: { ...scopedGroup, axisPriority: [variantAxis.id] },
      });
      await tx.inventoryVariantOptionImage.create({
        data: {
          ...scopedGroup, definitionId: variantAxis.id,
          optionId: variantOption.id, assignmentId: groupImage.id, preferredMain: true,
        },
      });
      await tx.inventoryVariantMediaPreference.create({
        data: { ...childScope, noMain: true },
      });
      await tx.inventoryVariantMediaExclusion.create({
        data: { ...childScope, assignmentId: groupImage.id, sourceKind: "image" },
      });
      const unit = await tx.inventoryUnit.create({
        data: {
          ...projectScope,
          code: "carton",
          label: "Carton",
          dimension: "package",
        },
      });
      await tx.inventoryArticleUnit.create({
        data: {
          ...projectScope,
          articleId: article.id,
          unitCode: unit.code,
          roles: ["packaging"],
          numerator: "12",
          denominator: "1",
        },
      });
      await tx.inventoryArticleIdentifier.create({
        data: {
          ...projectScope,
          id: randomUUID(),
          articleId: article.id,
          kind: "internal_barcode",
          value: "RLS-ALTERNATE",
          unitCode: unit.code,
        },
      });
      await tx.notification.create({
        data: { ...owner, moduleId: "knowledge", kind: "rls_seed", title: "x" },
      });
      await tx.projectHomeLayout.create({
        data: { ...owner, revision: 1, widgets: [] },
      });
      await tx.notificationPreference.create({
        data: { ...owner, kind: "rls_seed", inApp: true, email: false },
      });
      await tx.financeDeliveryBatch.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          actorId: s.userId,
          entries: [
            { orderId: randomUUID(), status: "skipped" },
            { orderId: randomUUID(), status: "skipped" },
          ],
        },
      });
      const conversation = await tx.chatConversation.create({ data: owner });
      const conversationId = conversation.id;
      await tx.chatMessage.create({
        data: {
          ...owner,
          conversationId,
          sequence: 1,
          role: "user",
          text: "x",
        },
      });
      await tx.chatRun.create({
        data: { ...owner, conversationId, clientRequestId: randomUUID() },
      });
      await tx.chatProposal.create({
        data: {
          ...owner,
          conversationId,
          groupId: randomUUID(),
          version: 1,
          payload: {},
          payloadHash: "rls",
        },
      });
      // The inbox answers from its project's mailbox (a connector entity).
      const mailbox = await tx.entity.create({
        data: {
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          kind: "connectors",
          data: {
            provider: "email",
            fromAddress: "support@example.invalid",
            status: "read_verified",
          },
        },
      });
      mailboxes.set(s.projectId, mailbox.id);
      const inbox = await tx.supportInbox.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          name: "Synthetic RLS inbox",
          channels: ["email"],
          emailAddress: "support@example.invalid",
          emailConnectionId: mailbox.id,
          createdBy: s.userId,
        },
      });
      const contact = await tx.supportContact.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          email: "customer@example.invalid",
        },
      });
      await tx.supportContactIdentity.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          contactId: contact.id,
          inboxId: inbox.id,
          channel: "widget",
          externalUserId: "rls-user",
        },
      });
      const ticket = await tx.supportTicket.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          number: 1,
          inboxId: inbox.id,
          contactId: contact.id,
          subject: "Synthetic RLS ticket",
          channel: "email",
        },
      });
      const message = await tx.supportMessage.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          ticketId: ticket.id,
          kind: "customer",
          authorContactId: contact.id,
          bodyText: "Synthetic RLS message",
          channel: "email",
          visibleToCustomer: true,
        },
      });
      await tx.supportAttachment.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          messageId: message.id,
          fileId,
          name: "rls.txt",
          mime: "text/plain",
          size: 1,
        },
      });
      await tx.supportTicketCounter.create({
        data: {
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          lastNumber: 1,
        },
      });
      await tx.supportTicketEvent.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          ticketId: ticket.id,
          type: "created",
          actorKind: "system",
          before: {},
          after: {},
        },
      });
      await seedFinance(tx, s, mailbox.id, fileId);
      await seedWork(tx, s, fileId);
      await seedIssues(tx, s, fileId);
      await seedSocial(tx, s, fileId);
      await seedWebmail(tx, s, mailbox.id);
      await seedAds(tx, s);
      const seoWebsite = await tx.seoWebsite.create({
        data: {
          ...t,
          name: "RLS SEO website",
          url: "https://rls.example.invalid/",
        },
      });
      const seoProperty = await tx.seoWebsiteProperty.create({
        data: {
          ...t,
          websiteId: seoWebsite.id,
          provider: "google-search-console",
          connectionId: randomUUID(),
          propertyId: "sc-domain:rls.example.invalid",
        },
      });
      const websiteRef = { ...t, websiteId: seoWebsite.id };
      const bindingRef = {
        ...websiteRef,
        bindingId: seoProperty.bindingId,
        provider: seoProperty.provider,
      };
      await tx.seoWebsiteIntelligence.create({
        data: { ...websiteRef, updatedBy: s.userId },
      });
      await tx.seoIntelligenceRun.create({
        data: {
          ...bindingRef,
          kind: "sync",
          key: "rls",
          status: "queued",
          actorId: s.userId,
        },
      });
      await tx.seoPerformanceDaily.create({
        data: {
          ...bindingRef,
          day: "2026-11-01",
          clicks: 1,
          impressions: 2,
          position: 4,
          fetchedAt: new Date(),
        },
      });
      await tx.seoSnapshot.create({
        data: {
          ...bindingRef,
          kind: "sitemap",
          key: "latest",
          value: [],
          fetchedAt: new Date(),
        },
      });
      await tx.seoRecommendation.create({
        data: {
          ...bindingRef,
          key: "rls",
          category: "performance",
          priority: "low",
          status: "open",
          evidence: {},
          source: "search_console",
          ruleVersion: "1",
          confidence: "low",
          message: "Fixture",
          startDate: "2026-11-01",
          endDate: "2026-11-01",
          detectedAt: new Date(),
          lastDetectedAt: new Date(),
        },
      });
      const cluster = await tx.seoKeywordCluster.create({
        data: { ...websiteRef, name: "Synthetic keywords" },
      });
      const seoKeyword = await tx.seoKeyword.create({
        data: {
          ...websiteRef, keyword: "Synthetic keyword", normalized: "synthetic keyword",
          country: "DE", language: "de", stage: "selected", status: "active",
          clusterId: cluster.id, tags: [], landingPages: [],
        },
      });
      const research = await tx.seoKeywordResearch.create({
        data: {
          ...websiteRef, provider: "dataforseo", capability: "keywordResearch", pricingVersion: "fixture",
          actorId: s.userId, requestHash: "fixture", input: {}, status: "succeeded", estimatedCostMicros: 10,
        },
      });
      await tx.seoKeywordMeasurement.create({
        data: {
          ...websiteRef, keywordId: seoKeyword.id, researchId: research.id, provider: research.provider,
          capability: research.capability, observedAt: new Date(), data: {},
        },
      });
      await tx.seoKeywordFavorite.create({
        data: { ...websiteRef, keywordId: seoKeyword.id, userId: s.userId },
      });
      const projectBudget = { ...t, scopeKey: "project:" + t.projectId };
      await tx.seoKeywordBudget.create({ data: { ...projectBudget, limitMicros: 10n } });
      await tx.seoKeywordBudgetMonth.create({ data: { ...projectBudget, month: "2026-12", reservedMicros: 4n } });
      await tx.seoCompetitor.create({
        data: { ...websiteRef, domain: "other.example.org", country: "DE", language: "de", status: "active", source: "manual" },
      });
      const tracking = await tx.seoRankTracking.create({
        data: { ...websiteRef, keywordId: seoKeyword.id, ownerId: s.userId, terms: {}, contextKey: "fixture" },
      });
      await tx.seoRankObservation.create({
        data: {
          ...websiteRef, trackingId: tracking.id, researchId: research.id, contextKey: "fixture",
          keyword: seoKeyword.keyword, observedAt: new Date(), position: 1, payload: {},
        },
      });
      await tx.seoContentPage.create({ data: { ...websiteRef, url: seoWebsite.url } });
      const brief = await tx.seoContentBrief.create({
        data: { ...websiteRef, identityKey: "test", createdByUserId: s.userId },
      });
      await tx.seoContentBriefRevision.create({
        data: { ...websiteRef, briefId: brief.id, version: 1, document: {}, createdByUserId: s.userId },
      });
      await tx.seoConversionGoalMapping.create({
        data: { ...websiteRef, provider: "matomo", connectionId: randomUUID(), siteId: "1",
          externalGoalId: "1", label: "Registration", category: "registration", createdBy: s.userId, updatedBy: s.userId },
      });
      await tx.seoStrategyGoal.create({
        data: { ...websiteRef, title: "Page clicks", scopeKind: "website", metric: "organic_clicks",
          startDate: "2026-11-01", endDate: "2026-11-10", baseline: 1, target: 2, ownerUserId: s.userId, createdBy: s.userId },
      });
      const measure = await tx.seoStrategyMeasure.create({
        data: { ...websiteRef, title: "Update content", kind: "content_refresh", ownerUserId: s.userId, createdBy: s.userId },
      });
      await tx.seoStrategyMeasureEvent.create({
        data: { ...websiteRef, measureId: measure.id, eventKey: "created", kind: "created", actorId: s.userId, evidence: {} },
      });
      const automation = await tx.seoStrategyAutomation.create({
        data: { ...websiteRef, kind: "daily_summary", ownerUserId: s.userId,
          enabled: true, notification: false, intervalHours: 24, minimumImpact: 1, nextRunAt: new Date() },
      });
      await tx.seoStrategyReport.create({
        data: { ...websiteRef, automationId: automation.id, kind: automation.kind,
          slotAt: new Date(), quality: "limited", evidence: {} },
      });
      await tx.seoGeoPrompt.create({ data: {
        ...websiteRef, question: "Which resources cover this synthetic topic?",
        groupName: "RLS", platform: "google_ai_mode", country: "DE", language: "de",
        entities: [], ownerId: s.userId,
      } });
      await tx.seoOAuthState.create({
        data: {
          ...t,
          id: randomUUID(),
          userId: s.userId,
          stateHash: randomUUID(),
          appConnectionId: randomUUID(),
          verifierCiphertext: "synthetic",
          verifierKeyId: "synthetic",
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      return inbox.id;
    });
  }

  // One row in every project management table (ADR 0016).
  async function seedCommerce(tx: DbTx, scope: Scope, keyId: string, stockItem: { id: string; articleId: string }, warehouseId: string,
    native: { customerId: string; orderId: string; lineId: string },
  ) {
    const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
    const installation = await tx.commerceInstallation.create({
      data: { ...tenant, name: "Synthetic RLS connector", connectorType: "fixture" },
    });
    const account = await tx.commercePlatformAccount.create({
      data: {
        ...tenant, installationId: installation.id,
        platformType: "fixture", providerNamespace: "orbit-rls", externalAccountId: "account", name: "Fixture account",
      },
    });
    const channel = await tx.commerceChannel.create({
      data: {
        ...tenant, accountId: account.id, externalChannelId: "shop", kind: "shop", name: "Fixture shop", locale: "de", currency: "EUR",
      },
    });
    await tx.commerceStockRule.create({ data: {
      ...tenant, id: randomUUID(), channelId: channel.id, policy: {},
    } });
    const identity = { ...tenant, installationId: installation.id };
    const profile = { ...tenant, channelId: channel.id, stream: "channel-profile" };
    await tx.commerceKeyBinding.create({ data: { ...identity, keyId } });
    await tx.commerceKeyChannelGrant.create({ data: { ...tenant, keyId, channelId: channel.id } });
    await tx.commerceDiscoveryProposal.create({
      data: { ...identity, identity: "a".repeat(64), kind: "account", sourceRevision: "v1", sequence: 1n, payload: {} },
    });
    await tx.commerceInboxReceipt.create({
      data: { ...identity, keyId, kind: "discovery", requestRef: "report", payloadHash: "a".repeat(64) },
    });
    const orderReceipt = await tx.commerceInboxReceipt.create({ data: {
      ...identity, channelId: channel.id, keyId, kind: "order_import", requestRef: "order", payloadHash: "a".repeat(64),
    } });
    const importId = randomUUID();
    await tx.commerceOrderImport.create({ data: {
      ...tenant, id: importId, channelId: channel.id, accountId: account.id, externalOrderId: "order",
      externalOrderNumber: "Order 1", currentReceiptId: orderReceipt.id, inventoryAuthority: "channel_claim",
      orderId: native.orderId, customerId: native.customerId,
    } });
    await tx.commerceOrderImportRevision.create({ data: { ...tenant, importId, receiptId: orderReceipt.id, sourceRevision: "r1", sequence: 1 } });
    await tx.commerceOrderLineLink.create({ data: { ...tenant, importId, draftLineId: randomUUID(), externalLineId: "line" } });
    await tx.commerceCustomerIdentity.create({ data: { ...tenant, id: randomUUID(), accountId: account.id, externalRef: "customer", customerId: native.customerId } });
    await tx.commerceOrderPolicy.create({ data: { ...tenant, id: randomUUID(), channelId: channel.id, policy: {} } });
    const mapping = await tx.commerceOrderMapping.create({ data: {
      ...tenant, id: randomUUID(), channelId: channel.id, kind: "shipping", externalRef: "delivery", targetId: randomUUID(),
    } });
    const lifecycleScope = { ...tenant, channelId: channel.id };
    const digest = "a".repeat(64);
    const receipt = await tx.commerceInboxReceipt.create({ data: {
      ...identity, ...lifecycleScope, keyId, kind: "lifecycle-payment", requestRef: "payment", payloadHash: digest,
    } });
    const objectRef = randomUUID();
    await tx.commerceLifecycleEvent.create({ data: {
      ...lifecycleScope, id: randomUUID(), orderRef: importId, receiptId: receipt.id, objectRef,
      kind: "payment", businessKey: digest, externalRef: "payment", sourceRevision: "r1", sequence: 1,
    } });
    await tx.commerceLifecycleEffect.create({ data: {
      ...lifecycleScope, id: randomUUID(), receiptId: receipt.id, kind: "payment", authorityKey: digest,
    } });
    await tx.commerceLifecycleProjection.create({ data: { ...lifecycleScope, resourceId: objectRef, stream: "lifecycle-payments", digest } });
    await tx.commerceLifecycleDirty.create({ data: { ...lifecycleScope, resourceId: objectRef, stream: "lifecycle-payments" } });
    await tx.commerceMethodRevision.create({ data: {
      ...lifecycleScope, id: randomUUID(), mappingId: mapping.id, externalRef: mapping.externalRef,
      kind: "shipping", version: mapping.version, targetId: mapping.targetId,
    } });
    await tx.commerceSyncState.create({ data: profile });
    await tx.commerceChannelChange.create({ data: { ...profile, revision: 1, operation: "tombstone" } });
    const position = { ...profile, revision: 1, contextHash: "a".repeat(64), expiresAt: new Date(Date.now() + 86_400_000) };
    const cursor = await tx.commerceSyncCursor.create({ data: position });
    const snapshot = await tx.commerceSyncSnapshot.create({ data: { ...position, cursorId: cursor.id, payload: {} } });
    await tx.commerceSyncSnapshotEntry.create({ data: { ...tenant, snapshotId: snapshot.id, entryKey: "test", payload: {} } });
    const { articleId } = stockItem;
    await tx.commerceCatalogDirty.create({ data: { ...tenant, channelId: channel.id, articleId } });
    await tx.commerceArticleAssignment.create({ data: {
      ...tenant, channelId: channel.id, subjectKind: "article", subjectId: articleId,
    } });
    const listing = await tx.commerceListing.create({ data: {
      ...tenant, channelId: channel.id, articleId, externalIdentifiers: [],
    } });
    await tx.commerceCatalogProjection.create({ data: {
      ...tenant, channelId: channel.id, kind: "listing", resourceId: listing.id, revision: 1, payload: {},
    } });
    const allocation = await tx.inventoryChannelAllocation.create({ data: {
      ...tenant, id: randomUUID(), channelId: channel.id, listingId: listing.id, articleId,
      warehouseId, requestRef: "rls-allocation", requestHash: "a".repeat(64),
      unitCode: "EA", quantity: 1,
    } });
    await tx.inventoryChannelAllocationLine.create({ data: {
      ...tenant, id: randomUUID(), allocationId: allocation.id, itemId: stockItem.id, quantity: 1,
    } });
    await tx.inventoryChannelStockReceipt.create({ data: {
      ...tenant, id: randomUUID(), channelId: channel.id, allocationId: allocation.id,
      kind: "publication", requestRef: "rls-publication", requestHash: "b".repeat(64), result: {},
    } });
    const transferred = await tx.inventoryChannelStockReceipt.create({ data: {
      ...tenant, id: randomUUID(), channelId: channel.id, allocationId: allocation.id,
      kind: "consumption", requestRef: "rls-consumption", requestHash: "c".repeat(64), result: {},
    } });
    await tx.inventoryChannelHandoff.create({ data: {
      ...tenant, receiptId: transferred.id, orderId: native.orderId, orderLineId: native.lineId, requestHash: "c".repeat(64),
    } });
    const content = { ...tenant, channelId: channel.id };
    await tx.commerceContentPolicy.create({ data: { ...content, requirements: {}, locales: [] } });
    await tx.commerceContentOverride.create({ data: { ...content, subjectId: articleId, subjectKind: "article", data: {} } });
    await tx.commerceTaxonomyReport.create({ data: { ...content, id: randomUUID(), sourceSequence: 1n, sourceRevision: "fixture", mode: "full", parts: 1, chunks: {} } });
    await tx.commerceTaxonomyMapping.create({ data: { ...content, kind: "category", nativeId: randomUUID(), data: {} } });
    await tx.commerceContentApproval.create({
      data: { ...content, articleId, listingId: listing.id, version: 1, digest: "a".repeat(64), payload: [], approvedBy: randomUUID() },
    });
    const priceProfile = await tx.commercePriceProfile.create({
      data: { ...content, audience: "B2C", currency: "EUR", allowStandardPrice: true },
    });
    const price = { ...content, listingId: listing.id, profileId: priceProfile.id };
    await tx.commercePriceRelease.create({
      data: { ...price, version: 1, profileRevision: 1, digest: "a".repeat(64), snapshot: {}, approvedBy: scope.userId },
    });
    const target = await tx.commercePriceTarget.create({ data: { ...price, releaseVersion: 1 } });
    await tx.commercePriceDirty.create({ data: { ...content, targetId: target.id } });
    await tx.commerceChannelMediaRelease.create({
      data: { ...content, assignmentId: randomUUID(), versionId: randomUUID(), releasedBy: randomUUID() },
    });
  }

  async function seedPacktisch(
    tx: DbTx, s: Scope, warehouseId: string, orderId: string, pickId: string,
    shipment: { id: string; deliveryId: string },
  ) {
    const scope = { projectId: s.projectId, workspaceId: s.workspaceId };
    const station = await tx.packWorkstation.create({ data: {
      ...scope, id: randomUUID(), warehouseId, name: "Synthetic workstation", site: "RLS",
    } });
    const device = await tx.packDevice.create({ data: {
      ...scope, id: randomUUID(), stationId: station.id, label: "Synthetic device",
    } });
    await tx.packStationGrant.create({ data: {
      ...scope, stationId: station.id, userId: s.userId, role: "operator",
    } });
    const route = await tx.packPilotRoute.create({ data: {
      ...scope, id: randomUUID(), warehouseId, methodId: randomUUID(),
    } });
    const task = await tx.packTask.create({ data: {
      ...scope, id: randomUUID(), orderId, pickId, warehouseId, routeId: route.id,
      methodId: route.methodId, routeRevision: 1, methodRevision: 1, status: "booked",
      deliveryId: shipment.deliveryId, snapshot: {},
    } });
    const session = await tx.packSession.create({ data: {
      ...scope, id: randomUUID(), taskId: task.id, stationId: station.id, deviceId: device.id,
      orderId, userId: s.userId, status: "booked", leaseUntil: new Date(0), draft: {},
      deliveryId: shipment.deliveryId,
    } });
    await tx.packPieceShipment.create({ data: {
      ...scope, sessionId: session.id, pieceId: randomUUID(), generation: 1,
      deliveryId: shipment.deliveryId, shipmentId: shipment.id,
    } });
    await tx.packReceipt.create({ data: {
      ...scope, sessionId: session.id, requestId: randomUUID(), requestHash: "fixture", result: {},
    } });
  }

  async function seedErpWorkflow(tx: DbTx, s: Scope, orderId: string) {
    const scope = { workspaceId: s.workspaceId, projectId: s.projectId };
    const definitionId = randomUUID();
    const versionId = randomUUID();
    const runId = randomUUID();
    const stepId = randomUUID();
    const subjectKey = `order:${orderId}:0`;

    await tx.erpWorkflowDefinition.create({
      data: { ...scope, id: definitionId, name: "RLS fixture", draftConfig: {}, createdBy: s.userId },
    });
    await tx.erpWorkflowVersion.create({
      data: { ...scope, id: versionId, definitionId, version: 1, config: {}, actorId: s.userId },
    });
    await tx.erpWorkflowRun.create({
      data: {
        ...scope, id: runId, definitionId, versionId, subjectKey, startKey: subjectKey,
        trigger: "manual", mode: "manual", state: "waiting", refs: { orderId }, actorId: s.userId,
      },
    });
    await tx.erpWorkflowStep.create({
      data: { ...scope, id: stepId, runId, index: 0, state: "waiting", action: "review_order" },
    });
    await tx.erpWorkflowAttempt.create({
      data: { ...scope, id: randomUUID(), stepId, number: 1, outcome: "waiting" },
    });
    await tx.erpWorkflowConflict.create({
      data: {
        ...scope, id: randomUUID(), eventId: randomUUID(), trigger: "order_ready",
        subjectKey, candidateVersionIds: [versionId, randomUUID()],
      },
    });
    await tx.erpWorkflowReadiness.create({
      data: { ...scope, orderId, epoch: 1, ready: true },
    });
  }

  async function seedWebmail(tx: DbTx, s: Scope, connectionId: string) {
    const owner = { workspaceId: s.workspaceId, projectId: s.projectId };
    const mailbox = await tx.webmailMailbox.create({
      data: {
        ...owner,
        id: randomUUID(),
        emailConnectionId: connectionId,
        createdBy: s.userId,
      },
    });
    await tx.workMailIntake.create({
      data: {
        ...owner,
        id: randomUUID(),
        mailboxId: mailbox.id,
        ruleVersion: 1,
        eventKey: "rls-event",
        requestedBy: s.userId,
        title: "RLS mail",
        state: "waiting",
        bindingId: randomUUID(),
      },
    });
    await tx.webmailMailboxGrant.create({
      data: {
        ...owner,
        mailboxId: mailbox.id,
        userId: s.userId,
        canRead: true,
        grantedBy: s.userId,
      },
    });
    const later = new Date(Date.now() + 60_000);
    await tx.webmailSession.create({
      data: {
        ...owner,
        id: randomUUID(),
        mailboxId: mailbox.id,
        userId: s.userId,
        authSessionId: "rls-seed",
        handoffExpiresAt: later,
        expiresAt: later,
      },
    });
    await tx.webmailConversion.create({
      data: {
        ...owner,
        id: randomUUID(),
        mailboxId: mailbox.id,
        dedupeKey: "d".repeat(64),
        mode: "create",
        target: "support.ticket",
        attemptId: randomUUID(),
        leaseUntil: later,
        folder: "INBOX",
        uid: 1,
        uidValidity: "1",
        actorId: s.userId,
      },
    });
  }

  async function seedWork(tx: DbTx, s: Scope, fileId: string) {
    const row = () => ({
      id: randomUUID(),
      workspaceId: s.workspaceId,
      projectId: s.projectId,
    });
    const initiative = await tx.workInitiative.create({
      data: {
        ...row(),
        key: "RLS",
        title: "Synthetic RLS initiative",
        createdBy: s.userId,
      },
    });
    workInitiatives.set(s.projectId, initiative.id);
    const milestone = await tx.workMilestone.create({
      data: {
        ...row(),
        initiativeId: initiative.id,
        title: "Synthetic milestone",
        createdBy: s.userId,
      },
    });
    await tx.workTaskCounter.create({
      data: {
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        lastNumber: 2,
      },
    });
    const task = (number: number, parentTaskId?: string) =>
      tx.workTask.create({
        data: {
          ...row(),
          number,
          initiativeId: initiative.id,
          milestoneId: milestone.id,
          parentTaskId,
          title: "Synthetic RLS task",
          status: "todo",
          statusCategory: "todo",
          rank: `a${number}`,
          createdBy: s.userId,
        },
      });
    const first = await task(1);
    const second = await task(2, first.id);
    const series = await tx.workMeetingSeries.create({
      data: {
        ...row(),
        title: "RLS series",
        timeZone: "UTC",
        durationMinutes: 30,
        organizerId: s.userId,
        participantIds: [s.userId],
        busyReaderIds: [],
        agenda: "",
      },
    });
    const session = await tx.workMeetingSession.create({
      data: { ...row(), seriesId: series.id, ordinal: 0, startsAt: new Date() },
    });
    await tx.workMeetingDecision.create({
      data: {
        ...row(),
        sessionId: session.id,
        title: "RLS decision",
        taskId: first.id,
        assigneeUserId: s.userId,
        dueDate: new Date(),
      },
    });
    const room = await tx.workChatRoom.create({
      data: {
        ...row(),
        kind: "channel",
        title: "RLS room",
        creatorId: s.userId,
        memberIds: [s.userId],
      },
    });
    await tx.workChatMessage.create({
      data: {
        ...row(),
        roomId: room.id,
        sequence: 1,
        authorId: s.userId,
        body: "RLS message",
        mentionIds: [],
      },
    });
    await tx.workTimeEntry.create({
      data: {
        ...row(),
        taskId: first.id,
        userId: s.userId,
        startsAt: new Date(),
        minutes: 15,
      },
    });
    await tx.workChecklistItem.create({
      data: { ...row(), taskId: first.id, text: "Synthetic item" },
    });
    await tx.workTaskDependency.create({
      data: {
        ...row(),
        taskId: first.id,
        dependsOnTaskId: second.id,
        createdBy: s.userId,
      },
    });
    await tx.workComment.create({
      data: {
        ...row(),
        taskId: first.id,
        authorKind: "user",
        authorUserId: s.userId,
        bodyText: "Synthetic comment",
      },
    });
    await tx.workAttachment.create({
      data: {
        ...row(),
        taskId: first.id,
        fileId,
        name: "rls.txt",
        mime: "text/plain",
        size: 1,
        addedBy: s.userId,
      },
    });
    await tx.workTaskWatcher.create({
      data: {
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        taskId: first.id,
        userId: s.userId,
      },
    });
    await tx.workEvent.create({
      data: {
        ...row(),
        taskId: first.id,
        type: "created",
        actorKind: "user",
        actorId: s.userId,
      },
    });
    // AI project manager (ADR 0017).
    await tx.workPmState.create({
      data: {
        ...row(),
        initiativeId: initiative.id,
        enabled: true,
        updatedBy: s.userId,
      },
    });
    await tx.workPlanProposal.create({
      data: {
        ...row(),
        initiativeId: initiative.id,
        kind: "new_plan",
        status: "draft",
        requestedBy: s.userId,
        requestedVia: "ui",
      },
    });
    await tx.workPmFinding.create({
      data: {
        ...row(),
        initiativeId: initiative.id,
        rule: "overdue",
        severity: "warning",
        fingerprint: `overdue:${first.id}`,
        taskIds: [first.id],
      },
    });
    await tx.workPmReport.create({
      data: {
        ...row(),
        initiativeId: initiative.id,
        kind: "status_report",
        stateHash: "0".repeat(64),
        body: "Synthetic report",
      },
    });
    await tx.workHandoff.create({
      data: {
        ...row(),
        taskId: first.id,
        targetKey: "work.research",
        input: {},
        inputHash: "0".repeat(64),
        createdBy: s.userId,
      },
    });
    await tx.workCodingRun.create({
      data: {
        ...row(),
        taskId: first.id,
        repositoryKey: "orbit",
        provider: "manual",
        brief: {},
        briefHash: "0".repeat(64),
        createdBy: s.userId,
      },
    });
  }

  // One row in every issue center table (ADR 0018).
  async function seedIssues(tx: DbTx, s: Scope, fileId: string) {
    const row = () => ({
      id: randomUUID(),
      workspaceId: s.workspaceId,
      projectId: s.projectId,
    });
    await tx.issueCounter.create({
      data: {
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        lastNumber: 2,
      },
    });
    const issue = (number: number) =>
      tx.issue.create({
        data: {
          ...row(),
          number,
          title: "Synthetic RLS issue",
          createdBy: s.userId,
        },
      });
    const first = await issue(1);
    const second = await issue(2);
    issueRows.set(s.projectId, first.id);
    await tx.issueReport.create({
      data: {
        ...row(),
        issueId: first.id,
        sourceKind: "manual",
        title: "Synthetic report",
        symptoms: "Synthetic symptoms",
        occurredAt: new Date(),
        reportedByKind: "user",
        reportedById: s.userId,
      },
    });
    await tx.issueEvent.create({
      data: {
        ...row(),
        issueId: first.id,
        type: "created",
        actorKind: "user",
        actorId: s.userId,
      },
    });
    await tx.issueAttachment.create({
      data: {
        ...row(),
        issueId: first.id,
        fileId,
        name: "rls.txt",
        mime: "text/plain",
        size: 1,
        addedBy: s.userId,
      },
    });
    await tx.issueDuplicateCandidate.create({
      data: {
        ...row(),
        issueId: second.id,
        candidateIssueId: first.id,
        method: "lexical",
        score: 0.5,
      },
    });
    await tx.issueExternalRef.create({
      data: {
        ...row(),
        issueId: first.id,
        system: "github",
        externalId: "eds-labs/orbit#1",
        createdBy: s.userId,
      },
    });
    await tx.issueDelivery.create({
      data: {
        ...row(),
        issueId: first.id,
        kind: "pr_merged",
        source: "manual",
        observedAt: new Date(),
        recordedBy: s.userId,
      },
    });
  }

  // One row in every ads table (ADR 0025).
  async function seedAds(tx: DbTx, s: Scope) {
    const scope = { workspaceId: s.workspaceId, projectId: s.projectId };
    const account = await tx.adAccount.create({
      data: {
        id: randomUUID(),
        ...scope,
        provider: "meta",
        externalId: randomUUID(),
        name: "Synthetic RLS ad account",
        currency: "EUR",
        timezone: "UTC",
        connectionId: randomUUID(),
        createdBy: s.userId,
      },
    });
    await tx.adSyncState.create({
      data: {
        ...scope,
        accountId: account.id,
        stream: "structure",
        nextRunAt: new Date(),
      },
    });
    await tx.adProviderThrottle.create({
      data: {
        ...scope,
        scope: "meta",
        bucket: "rls_bucket",
        windowStart: new Date(),
      },
    });
    await tx.adOAuthState.create({
      data: {
        id: randomUUID(),
        ...scope,
        stateHash:
          randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", ""),
        provider: "meta",
        appConnectionId: randomUUID(),
        userId: s.userId,
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
  }

  // One row in every social table (ADR 0020).
  async function seedSocial(tx: DbTx, s: Scope, fileId: string) {
    const row = () => ({
      id: randomUUID(),
      workspaceId: s.workspaceId,
      projectId: s.projectId,
    });
    const scope = { workspaceId: s.workspaceId, projectId: s.projectId };
    const account = await tx.socialAccount.create({
      data: {
        ...row(),
        connectionId: randomUUID(),
        platform: "telegram",
        externalId: randomUUID(),
        handle: "@rls",
        displayName: "Synthetic RLS channel",
        createdBy: s.userId,
      },
    });
    const post = await tx.socialPost.create({
      data: { ...row(), scheduleTimezone: "UTC", createdBy: s.userId },
    });
    const variant = await tx.socialPostVariant.create({
      data: {
        ...row(),
        postId: post.id,
        accountId: account.id,
        body: "RLS",
        contentHash: "c".repeat(64),
      },
    });
    await tx.socialPostMedia.create({
      data: {
        ...row(),
        variantId: variant.id,
        fileId,
        position: 0,
        kind: "image",
        sha256: "d".repeat(64),
      },
    });
    const publication = await tx.socialPublication.create({
      data: {
        ...row(),
        variantId: variant.id,
        accountId: account.id,
        idempotencyKey: randomUUID(),
      },
    });
    await tx.socialDeliveryAttempt.create({
      data: {
        ...row(),
        publicationId: publication.id,
        step: "publish",
        outcome: "ok",
        requestHash: "e".repeat(64),
        startedAt: new Date(),
      },
    });
    await tx.socialAccountThrottle.create({
      data: {
        ...scope,
        accountId: account.id,
        window: "minute",
        windowStart: new Date(),
        count: 1,
      },
    });
    await tx.socialOAuthState.create({
      data: {
        ...row(),
        stateHash: randomUUID(),
        platform: "x",
        appConnectionId: randomUUID(),
        userId: s.userId,
        codeVerifierCiphertext: "sealed",
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
    await tx.socialMetricSnapshot.create({
      data: {
        ...row(),
        publicationId: publication.id,
        metric: "likes",
        value: 1,
        period: "lifetime",
        observedAt: new Date(),
      },
    });
    await tx.socialProviderState.create({
      data: {
        ...scope,
        namespace: "instagram.workflow",
        recordKey: randomUUID(),
        body: {},
      },
    });
    await tx.socialMediaAsset.create({
      data: {
        ...row(),
        fileId,
        jpegFileId: fileId,
        name: "rls.png",
        mime: "image/png",
        width: 10,
        height: 10,
        size: 1,
        jpegWidth: 10,
        jpegHeight: 10,
        jpegSize: 1,
        sha256: "f".repeat(64),
        createdBy: s.userId,
      },
    });
  }

  // One row in every finance table, with a balanced posted entry.
  async function seedFinance(
    tx: DbTx,
    s: Scope,
    connectionId: string,
    fileId: string,
  ) {
    const row = () => ({
      id: randomUUID(),
      workspaceId: s.workspaceId,
      projectId: s.projectId,
    });
    const bank = await tx.financeAccount.create({
      data: {
        ...row(),
        code: "1000",
        name: "Bank",
        type: "asset",
        paymentAccount: true,
      },
    });
    financeAccounts.set(s.projectId, bank.id);
    const costs = await tx.financeAccount.create({
      data: { ...row(), code: "6000", name: "Costs", type: "expense" },
    });
    const category = await tx.financeCategory.create({
      data: {
        ...row(),
        name: "Software",
        kind: "expense",
        accountId: costs.id,
      },
    });
    const costCenter = await tx.financeCostCenter.create({
      data: { ...row(), code: "CC1", name: "Synthetic cost center" },
    });
    const counterparty = await tx.financeCounterparty.create({
      data: {
        ...row(),
        name: "Synthetic vendor",
        normalizedName: "synthetic vendor",
        defaultCategoryId: category.id,
      },
    });
    await tx.businessPartnerAddress.create({
      data: {
        ...row(),
        partnerId: counterparty.id,
        street: "Fixture lane",
        postalCode: "11111",
        city: "Fixture town",
        countryCode: "DE",
      },
    });
    await tx.businessPartnerContact.create({
      data: {
        ...row(),
        partnerId: counterparty.id,
        kind: "support",
        email: "manufacturer-rls@example.invalid",
      },
    });
    const manufacturer = await tx.inventoryManufacturer.create({
      data: { ...row(), partnerId: counterparty.id },
    });
    const brand = await tx.inventoryBrand.create({
      data: { ...row(), name: "RLS brand", ownerPartnerId: counterparty.id },
    });
    await tx.inventoryManufacturerBrand.create({
      data: {
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        manufacturerId: manufacturer.id,
        brandId: brand.id,
      },
    });
    const article = await tx.inventoryArticle.findFirstOrThrow({
      where: { sku: "RLS" },
    });
    await tx.inventoryArticle.update({
      where: { id: article.id },
      data: { manufacturerId: manufacturer.id, brandId: brand.id },
    });
    const inventoryFileId = randomUUID();
    const inventoryFile = await tx.file.create({
      data: {
        ...row(),
        id: inventoryFileId,
        moduleId: "inventory",
        key: `projects/${s.projectId}/inventory/${inventoryFileId}`,
        name: "private-factory-handbook.pdf",
        mime: "application/pdf",
        size: 1,
        sha256: "0".repeat(64),
        encryption: "aes-256-gcm/v1",
        createdBy: s.userId,
      },
    });
    await tx.inventoryManufacturerDocument.create({
      data: {
        ...row(),
        manufacturerId: manufacturer.id,
        fileId: inventoryFile.id,
        kind: "technical",
        label: "Private handbook",
      },
    });
    const mediaAsset = await tx.inventoryMediaAsset.create({
      data: { ...row(), kind: "document" },
    });
    const mediaVersion = await tx.inventoryMediaVersion.create({
      data: {
        ...row(),
        assetId: mediaAsset.id,
        number: 1,
        label: "RLS fixture",
        fileId: inventoryFile.id,
        distributionSafe: true,
        createdBy: s.userId,
      },
    });
    await tx.inventoryMediaAsset.update({
      where: { id: mediaAsset.id },
      data: { currentVersionId: mediaVersion.id },
    });
    const mediaAssignment = await tx.inventoryMediaAssignment.create({
      data: {
        ...row(),
        assetId: mediaAsset.id,
        kind: "document",
        role: "manual",
        ownerKind: "articles",
        articleId: article.id,
        visibility: "external",
      },
    });
    await tx.inventoryMediaRelease.create({
      data: {
        ...row(),
        assignmentId: mediaAssignment.id,
        assetId: mediaAsset.id,
        versionId: mediaVersion.id,
        scope: "public",
        releasedBy: s.userId,
      },
    });
    const validFrom = new Date("2026-01-01T00:00:00.000Z");
    const request = () => ({ requestId: randomUUID(), requestHash: "a".repeat(64) });
    const salesList = await tx.salesPriceList.create({ data: {
      ...row(), currency: "EUR", code: "RLS", standard: true,
    } });
    await tx.salesPriceListRevision.create({ data: {
      ...row(), listId: salesList.id, version: 1, name: "Synthetic prices",
      validFrom, archived: false, recordedBy: s.userId, ...request(),
    } });
    const salesRule = await tx.salesPriceRule.create({ data: {
      ...row(), currency: "EUR", kind: "price", scope: "list",
      articleId: article.id, unitCode: "piece", listId: salesList.id,
    } });
    await tx.salesPriceRuleRevision.create({ data: {
      ...row(), ruleId: salesRule.id, version: 1, validFrom, priority: 0,
      archived: false, amountMicros: 12_000_000n, details: {}, baseUnit: "piece",
      numerator: "1", denominator: "1", recordedBy: s.userId, ...request(),
    } });
    await tx.salesArticleMarginRevision.create({ data: {
      ...row(), articleId: article.id, currency: "EUR", version: 1,
      mode: "warn", minimumMarginBasisPoints: 2000, costBasis: "manual",
      reason: "Synthetic policy", recordedBy: s.userId, ...request(),
    } });
    const salesVariant = await tx.inventoryVariant.findFirstOrThrow({
      where: { projectId: s.projectId, workspaceId: s.workspaceId, articleId: article.id },
    });
    await tx.salesVariantPricePolicyRevision.create({ data: {
      ...row(), articleId: article.id, variantGroupId: salesVariant.groupId,
      currency: "EUR", kind: "price", listId: salesList.id, version: 1,
      mode: "inherit", validFrom, reason: "Synthetic policy",
      recordedBy: s.userId, ...request(),
    } });
    await tx.pricingChangeSet.create({ data: {
      ...row(), owner: "sales", createdBy: s.userId, reason: "Synthetic approved change",
      actionId: randomUUID(), selection: {}, commands: [{}], reviews: [{}],
      fingerprint: "a".repeat(64), ...request(),
    } });
    const salesCostWatch = await tx.salesCostWatch.create({ data: {
      ...row(), articleId: article.id, listId: salesList.id, currency: "EUR", unit: "piece", version: 1,
      enabled: false, configuration: {}, configuredBy: s.userId, reason: "Synthetic cost watch", ...request(),
    } });
    await tx.salesCostProposal.create({ data: {
      ...row(), watchId: salesCostWatch.id, watchVersion: 1, changeKey: "b".repeat(64), snapshot: {},
    } });
    const salesDraftGroup = {
      kind: "customerDiscountGroup",
      code: "RLS",
      name: "Synthetic pricing draft group",
    };
    const salesDraft = await tx.salesPricingDraft.create({
      data: { ...row(), kind: salesDraftGroup.kind, code: salesDraftGroup.code },
    });
    const salesDraftRevision = await tx.salesPricingDraftRevision.create({
      data: {
        ...row(), draftId: salesDraft.id, kind: salesDraftGroup.kind, version: 1,
        archived: false, reason: "Synthetic test", value: salesDraftGroup,
        recordedBy: s.userId, ...request(),
      },
    });
    const salesPublication = await tx.salesPricingPublication.create({
      data: {
        ...row(), version: 1, reason: "Synthetic approved pricing",
        recordedBy: s.userId, ...request(),
      },
    });
    await tx.salesPricingPublicationEntry.create({
      data: {
        workspaceId: s.workspaceId, projectId: s.projectId, publicationId: salesPublication.id,
        publicationVersion: salesPublication.version, draftId: salesDraft.id,
        revisionId: salesDraftRevision.id, active: true,
      },
    });
    const company = await tx.crmCompany.create({ data: { ...row(), externalKey: "rls", name: "Test", counterpartyId: counterparty.id } });
    const offer = await tx.financeSaleOffer.create({
      data: {
        ...row(), companyId: company.id, revision: 1,
        externalKey: "rls-price-evidence", snapshot: {},
      },
    });
    await tx.salesOfferPriceEvidence.create({
      data: {
        workspaceId: s.workspaceId, projectId: s.projectId, offerId: offer.id, evidence: {},
      },
    });
    await tx.crmContact.create({data: { ...row(), name: "Test", email: "test@example.invalid", companyId: company.id }});
    const clientDoc = await tx.clientDocument.create({ data: { ...row(), companyId: company.id, title: "Test", createdBy: s.userId } });
    await tx.clientDocumentVersion.create({ data: { ...row(), documentId: clientDoc.id, number: 1, fileId } });
    const financeMailbox = await tx.financeMailbox.create({
      data: { ...row(), emailConnectionId: connectionId },
    });
    const document = await tx.financeDocument.create({
      data: {
        ...row(),
        fileId,
        sha256: "c".repeat(64),
        source: "email",
        mailboxId: financeMailbox.id,
        mimeType: "application/pdf",
        status: "booked",
      },
    });
    await tx.financeDocumentRevision.create({
      data: { ...row(), documentId: document.id, version: 1, changes: {} },
    });
    const entry = await tx.financeJournalEntry.create({
      data: {
        ...row(),
        number: "2026-000001",
        entryDate: new Date("2026-10-23"),
        kind: "invoice",
        documentId: document.id,
        postedBy: s.userId,
      },
    });
    const line = (accountId: string, side: string) => ({
      ...row(),
      entryId: entry.id,
      accountId,
      side,
      currency: "USD",
      amountMicros: 1_000_000n,
      fxRate: "1",
      rateDate: new Date("2026-10-23"),
      rateSource: "identity",
      baseAmountMicros: 1_000_000n,
    });
    await tx.financeJournalLine.create({
      data: {
        ...line(costs.id, "debit"),
        categoryId: category.id,
        costCenterId: costCenter.id,
      },
    });
    await tx.financeJournalLine.create({ data: line(bank.id, "credit") });
    await tx.financeEntryCounter.create({
      data: {
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        year: 2026,
        next: 2,
      },
    });
    const recurring = await tx.financeRecurring.create({
      data: {
        ...row(),
        name: "Synthetic subscription",
        counterpartyId: counterparty.id,
        categoryId: category.id,
        interval: "monthly",
        expectedAmountMicros: 1_000_000n,
        currency: "USD",
        nextDueDate: new Date("2026-11-23"),
      },
    });
    const invoice = await tx.financeInvoice.create({
      data: {
        ...row(),
        kind: "invoice",
        direction: "payable",
        counterpartyId: counterparty.id,
        number: "RLS-1",
        issueDate: new Date("2026-10-23"),
        currency: "USD",
        netMicros: 1_000_000n,
        taxMicros: 0n,
        totalMicros: 1_000_000n,
        status: "paid",
        documentId: document.id,
        recurringId: recurring.id,
        entryId: entry.id,
      },
    });
    await tx.financeInvoiceLine.create({
      data: {
        ...row(),
        invoiceId: invoice.id,
        description: "Synthetic line",
        amountMicros: 1_000_000n,
        categoryId: category.id,
      },
    });
    const payment = await tx.financePayment.create({
      data: {
        ...row(),
        date: new Date("2026-10-23"),
        direction: "outgoing",
        accountId: bank.id,
        currency: "USD",
        amountMicros: 1_000_000n,
        counterpartyId: counterparty.id,
      },
    });
    await tx.financePaymentAllocation.create({
      data: {
        ...row(),
        paymentId: payment.id,
        invoiceId: invoice.id,
        amountMicros: 1_000_000n,
        baseMicros: 1_000_000n,
      },
    });
    await tx.financeFxRate.create({
      data: {
        ...row(),
        date: new Date("2026-10-23"),
        currency: "USD",
        perEur: "1.160000",
        source: "ecb",
      },
    });
    await tx.financeExport.create({
      data: {
        ...row(),
        kind: "journal_csv",
        periodStart: new Date("2026-01-01"),
        periodEnd: new Date("2026-12-31"),
        fileId,
        sha256: "d".repeat(64),
        rowCount: 2,
        createdBy: s.userId,
      },
    });
  }

  beforeAll(async () => {
    tables = await db.$queryRaw<TableInfo[]>`
      SELECT c.relname,
             c.relrowsecurity AS rls,
             c.relforcerowsecurity AS force,
             has_table_privilege(current_user, c.oid, 'SELECT') AS select,
             has_table_privilege(current_user, c.oid, 'INSERT') AS insert,
             has_table_privilege(current_user, c.oid, 'UPDATE') AS update,
             has_table_privilege(current_user, c.oid, 'DELETE') AS delete
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
       ORDER BY c.relname`;
    const userA = await synthetic(),
      userB = await synthetic();
    const one = await workspace(userA),
      two = await workspace(userB);
    a = await project(one, userA);
    c = await project(one, userA);
    b = await project(two, userB);
    for (const s of [a, b, c]) inboxes.set(s.projectId, await seed(s));
    bEntityId = await asScope(
      b,
      async (tx) =>
        (
          await tx.entity.findFirstOrThrow({
            where: { projectId: b.projectId },
          })
        ).id,
    );
  });
  afterAll(async () => {
    await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
    await authDb.user.deleteMany({ where: { id: { in: users } } });
    await closeDatabase();
  });

  it("classifies every table in the public schema", () => {
    const known = [
      ...SCOPED_TABLES,
      ...OPERATIONS_TABLES,
      ...AP02_TABLES,
      ...SHIPPING_PROFILE_TABLES,
      ...STUDIO_TABLES,
      ...TENANCY_TABLES,
      ...AUTH_ONLY_TABLES,
      ...SYSTEM_TABLES,
      ...GRANTED_READ_TABLES,
      ...COUNTER_TABLES,
    ].sort();
    expect(tables.map((t) => t.relname).sort()).toEqual(known);
  });

  it("forces row-level security on every scoped and tenancy table", () => {
    for (const name of [
      ...SCOPED_TABLES,
      ...OPERATIONS_TABLES,
      ...AP02_TABLES,
      ...SHIPPING_PROFILE_TABLES,
      ...STUDIO_TABLES,
      ...TENANCY_TABLES,
      ...GRANTED_READ_TABLES,
      ...COUNTER_TABLES,
    ]) {
      const t = tables.find((x) => x.relname === name)!;
      expect({ name, rls: t.rls, force: t.force }).toEqual({
        name,
        rls: true,
        force: true,
      });
    }
  });

  it("grants the business role nothing on auth, membership and system tables", () => {
    for (const name of NO_APP_ACCESS) {
      const t = tables.find((x) => x.relname === name)!;
      expect({
        name,
        select: t.select,
        insert: t.insert,
        update: t.update,
        delete: t.delete,
      }).toEqual({
        name,
        select: false,
        insert: false,
        update: false,
        delete: false,
      });
    }
  });

  it("grants the business role read and append access to Representatives, order advances and Sales process records", async () => {
    for (const name of [...REPRESENTATIVES_TABLES, ...ADVANCE_TABLES, ...SALES_PROCESS_TABLES]) {
      const table = tables.find((row) => row.relname === name)!;
      expect({ name, grants: [table.select, table.insert, table.update, table.delete] })
        .toEqual({ name, grants: [true, true, false, false] });
      const [auth] = await authDb.$queryRaw<{ access: boolean }[]>`
        SELECT has_table_privilege(current_user, ${'"' + name + '"'}::regclass, 'SELECT,INSERT,UPDATE,DELETE') AS access
      `;
      expect(auth?.access, name).toBe(false);
    }
  });

  it("preserves immutable delivery follow-up identity and grants only lifecycle updates", async () => {
    const table = tables.find((row) => row.relname === SALES_FOLLOWUP_TABLE)!;
    expect([table.select, table.insert, table.update, table.delete]).toEqual([true, true, false, false]);
    const [columns] = await db.$queryRaw<{ status: boolean; actor: boolean; event: boolean; scope: boolean }[]>`
      SELECT
        has_column_privilege(current_user, '"SalesDeliveryFollowup"', 'status', 'UPDATE') AS status,
        has_column_privilege(current_user, '"SalesDeliveryFollowup"', 'actorId', 'UPDATE') AS actor,
        has_column_privilege(current_user, '"SalesDeliveryFollowup"', 'eventId', 'UPDATE') AS event,
        has_column_privilege(current_user, '"SalesDeliveryFollowup"', 'projectId', 'UPDATE') AS scope
    `;
    expect(columns).toEqual({ status: true, actor: false, event: false, scope: false });
    const [auth] = await authDb.$queryRaw<{ access: boolean }[]>`
      SELECT has_table_privilege(current_user, '"SalesDeliveryFollowup"', 'SELECT,INSERT,UPDATE,DELETE') AS access
    `;
    expect(auth?.access).toBe(false);
  });

  it("restricts reservation lifecycle writes to scoped append and lifecycle attributes", async () => {
    for (const name of SALES_RESERVATION_TABLES) {
      const table = tables.find((row) => row.relname === name)!;
      expect([table.select, table.insert, table.update, table.delete], name).toEqual([true, true, false, false]);
      const [auth] = await authDb.$queryRaw<{ access: boolean; edit: boolean }[]>`
        SELECT has_table_privilege(current_user, ${'"' + name + '"'}::regclass, 'SELECT,INSERT,UPDATE,DELETE') AS access,
          has_any_column_privilege(current_user, ${'"' + name + '"'}::regclass, 'UPDATE') AS edit
      `;
      expect(auth, name).toEqual({ access: false, edit: false });
    }
    const [columns] = await db.$queryRaw<{ publish: boolean; definition: boolean; date: boolean; line: boolean; receipt: boolean }[]>`
      SELECT has_column_privilege(current_user, '"SalesReservationPolicy"', 'active', 'UPDATE') AS publish,
        has_column_privilege(current_user, '"SalesReservationPolicy"', 'definition', 'UPDATE') AS definition,
        has_column_privilege(current_user, '"SalesReservationBinding"', 'expiresAt', 'UPDATE') AS date,
        has_column_privilege(current_user, '"SalesReservationBinding"', 'lineId', 'UPDATE') AS line,
        has_any_column_privilege(current_user, '"SalesReservationAction"', 'UPDATE') AS receipt
    `;
    expect(columns).toEqual({ publish: true, definition: false, date: true, line: false, receipt: false });
  });

  it("limits shipment batch and Sales order review grants to read, append and explicit column updates", async () => {
    for (const name of [SHIPMENT_BATCH_TABLE, ...SALES_ORDER_REVIEW_TABLES]) {
      const table = tables.find((row) => row.relname === name)!;
      expect({ name, grants: [table.select, table.insert, table.update, table.delete] })
        .toEqual({ name, grants: [true, true, false, false] });
      const [auth] = await authDb.$queryRaw<{ access: boolean }[]>`
        SELECT has_table_privilege(current_user, ${'"' + name + '"'}::regclass, 'SELECT,INSERT,UPDATE,DELETE') AS access
      `;
      expect(auth?.access, name).toBe(false);
    }
    const [columns] = await db.$queryRaw<{
      batchEntries: boolean; batchActor: boolean; reviewStatus: boolean; reviewSourceKey: boolean;
      decisionAny: boolean; holdActive: boolean; holdSubject: boolean; ruleState: boolean; ruleVersion: boolean;
    }[]>`
      SELECT
        has_column_privilege(current_user, '"LogisticsShipmentBatch"', 'entries', 'UPDATE') AS "batchEntries",
        has_column_privilege(current_user, '"LogisticsShipmentBatch"', 'actorId', 'UPDATE') AS "batchActor",
        has_column_privilege(current_user, '"SalesOrderReview"', 'status', 'UPDATE') AS "reviewStatus",
        has_column_privilege(current_user, '"SalesOrderReview"', 'sourceKey', 'UPDATE') AS "reviewSourceKey",
        has_any_column_privilege(current_user, '"SalesOrderReviewDecision"', 'UPDATE') AS "decisionAny",
        has_column_privilege(current_user, '"SalesOrderReviewHold"', 'active', 'UPDATE') AS "holdActive",
        has_column_privilege(current_user, '"SalesOrderReviewHold"', 'subjectId', 'UPDATE') AS "holdSubject",
        has_column_privilege(current_user, '"SalesOrderReviewRule"', 'state', 'UPDATE') AS "ruleState",
        has_column_privilege(current_user, '"SalesOrderReviewRule"', 'version', 'UPDATE') AS "ruleVersion"
    `;
    expect(columns).toEqual({
      batchEntries: true,
      batchActor: false,
      reviewStatus: true,
      reviewSourceKey: false,
      decisionAny: false,
      holdActive: true,
      holdSubject: false,
      ruleState: true,
      ruleVersion: false,
    });
  });

  it("uses explicit column grants or append-only access for AP02 records", () => {
    for (const name of AP02_TABLES) {
      const t = tables.find((row) => row.relname === name)!;
      expect({ name, grants: [t.select, t.insert, t.update, t.delete] })
        .toEqual({ name, grants: [true, true, false, false] });
    }
  });

  it("limits shipping profile grants and protects published revisions from edits", async () => {
    for (const name of SHIPPING_PROFILE_TABLES) {
      const table = tables.find((row) => row.relname === name)!;
      expect([table.select, table.insert, table.update, table.delete], name).toEqual([
        true, true, false, name === "LogisticsShippingProfileBinding",
      ]);
      const [auth] = await authDb.$queryRaw<{ access: boolean }[]>`
        SELECT has_table_privilege(current_user, ${'"' + name + '"'}::regclass, 'SELECT,INSERT,UPDATE,DELETE') AS access
      `;
      expect(auth?.access, name).toBe(false);
    }
    const [columns] = await db.$queryRaw<{
      draft: boolean; version: boolean; profileScope: boolean;
      bindingProfile: boolean; bindingScope: boolean; revision: boolean;
    }[]>`
      SELECT
        has_column_privilege(current_user, '"LogisticsShippingProfile"', 'draft', 'UPDATE') AS draft,
        has_column_privilege(current_user, '"LogisticsShippingProfile"', 'version', 'UPDATE') AS version,
        has_column_privilege(current_user, '"LogisticsShippingProfile"', 'projectId', 'UPDATE') AS "profileScope",
        has_column_privilege(current_user, '"LogisticsShippingProfileBinding"', 'profileId', 'UPDATE') AS "bindingProfile",
        has_column_privilege(current_user, '"LogisticsShippingProfileBinding"', 'projectId', 'UPDATE') AS "bindingScope",
        has_any_column_privilege(current_user, '"LogisticsShippingProfileRevision"', 'UPDATE') AS revision
    `;
    expect(columns).toEqual({
      draft: true, version: true, profileScope: false,
      bindingProfile: true, bindingScope: false, revision: false,
    });
  });

  it("grants the business role read and append access to retained Sales documents", () => {
    for (const name of [
      "SalesOrderConfirmation",
      "SalesOrderRevision",
      "SalesDeliverySource",
      "SalesInvoiceCorrection",
    ]) {
      const table = tables.find((row) => row.relname === name)!;
      expect({ name, grants: [table.select, table.insert, table.update, table.delete] })
        .toEqual({ name, grants: [true, true, false, false] });
    }
  });

  it("retains append-only access for Inventory reservation receipts", async () => {
    const [grants] = await db.$queryRaw<{
      selectable: boolean; insertable: boolean; mutable: boolean; deletable: boolean;
    }[]>`
      SELECT has_column_privilege(current_user, '"FinanceStockMovement"', 'reservationReceipt', 'SELECT') AS selectable,
             has_column_privilege(current_user, '"FinanceStockMovement"', 'reservationReceipt', 'INSERT') AS insertable,
             has_column_privilege(current_user, '"FinanceStockMovement"', 'reservationReceipt', 'UPDATE') AS mutable,
             has_table_privilege(current_user, '"FinanceStockMovement"', 'DELETE') AS deletable
    `;
    expect(grants).toEqual({ selectable: true, insertable: true, mutable: false, deletable: false });
  });

  it("allows Sales batch outcome updates without changing ownership or deleting receipts", async () => {
    const [grants] = await db.$queryRaw<{
      entries: boolean;
      updated: boolean;
      actor: boolean;
      project: boolean;
      deletion: boolean;
    }[]>`
      SELECT has_column_privilege(current_user, '"FinanceDeliveryBatch"', 'entries', 'UPDATE') AS entries,
             has_column_privilege(current_user, '"FinanceDeliveryBatch"', 'updatedAt', 'UPDATE') AS updated,
             has_column_privilege(current_user, '"FinanceDeliveryBatch"', 'actorId', 'UPDATE') AS actor,
             has_column_privilege(current_user, '"FinanceDeliveryBatch"', 'projectId', 'UPDATE') AS project,
             has_table_privilege(current_user, '"FinanceDeliveryBatch"', 'DELETE') AS deletion
    `;
    expect(grants).toEqual({
      entries: true,
      updated: true,
      actor: false,
      project: false,
      deletion: false,
    });
    expect(
      await attempt(
        a,
        `INSERT INTO "FinanceDeliveryBatch" (id, "workspaceId", "projectId", "actorId", entries)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, '[{},{}]'::jsonb)`,
        randomUUID(),
        a.workspaceId,
        a.projectId,
        b.userId,
      ),
    ).toMatchObject({ error: expect.stringMatching(/row-level security/i) });
  });

  it("limits profile revision, pin and organization template grants to immutable reads and inserts", async () => {
    for (const name of ["StudioProfile", "StudioProfileRevision", "StudioProfileLayoutReference", "StudioOrganizationTemplate"]) {
      const t = tables.find((row) => row.relname === name)!;
      expect({ name, grants: [t.select, t.insert, t.update, t.delete] })
        .toEqual({ name, grants: [true, true, false, false] });
    }
    const [grants] = await db.$queryRaw<{ draft: boolean; origin: boolean; document: boolean }[]>`
      SELECT has_column_privilege(current_user, '"StudioProfile"', 'draftRevision', 'UPDATE') AS draft,
             has_column_privilege(current_user, '"StudioProfile"', 'origin', 'UPDATE') AS origin,
             has_column_privilege(current_user, '"StudioProfileRevision"', 'document', 'UPDATE') AS document`;
    expect(grants).toEqual({ draft: true, origin: false, document: false });
  });

  it("limits the Studio business role to scoped drafts and publication transitions", async () => {
    for (const [name, canDelete] of [["StudioLayout", false], ["StudioLayoutRevision", true]] as const) {
      const table = tables.find((row) => row.relname === name)!;
      expect([table.select, table.insert, table.update, table.delete]).toEqual([true, true, false, canDelete]);
    }
    const [grants] = await db.$queryRaw<[{ headRevision: boolean; headScope: boolean; status: boolean; configuration: boolean }]>`
      SELECT has_column_privilege(current_user, '"StudioLayout"', 'revision', 'UPDATE') AS "headRevision",
             has_column_privilege(current_user, '"StudioLayout"', 'viewKey', 'UPDATE') AS "headScope",
             has_column_privilege(current_user, '"StudioLayoutRevision"', 'status', 'UPDATE') AS status,
             has_column_privilege(current_user, '"StudioLayoutRevision"', 'configuration', 'UPDATE') AS configuration`;
    expect(grants).toEqual({ headRevision: true, headScope: false, status: true, configuration: false });
  });

  it("keeps the audit log append-only and Project read/update-only", () => {
    const auditTable = tables.find((x) => x.relname === "AuditEvent")!;
    expect([
      auditTable.select,
      auditTable.insert,
      auditTable.update,
      auditTable.delete,
    ]).toEqual([true, true, false, false]);
    const projectTable = tables.find((x) => x.relname === "Project")!;
    expect([
      projectTable.select,
      projectTable.insert,
      projectTable.update,
      projectTable.delete,
    ]).toEqual([true, false, true, false]);
  });

  it("lets the business role only read granted connections and keep spend counters (ADR 0014)", () => {
    for (const name of GRANTED_READ_TABLES) {
      const t = tables.find((x) => x.relname === name)!;
      expect({
        name,
        grants: [t.select, t.insert, t.update, t.delete],
      }).toEqual({ name, grants: [true, false, false, false] });
    }
    for (const name of COUNTER_TABLES) {
      const counter = tables.find((x) => x.relname === name)!;
      expect({
        name,
        grants: [
          counter.select,
          counter.insert,
          counter.update,
          counter.delete,
        ],
      }).toEqual({ name, grants: [true, true, true, false] });
    }
  });

  it("keeps the auth role outside warehouse, stock and pick data", async () => {
    const grants = await authDb.$queryRaw<{ tableName: string; access: boolean }[]>`
      SELECT relname AS "tableName",
        has_table_privilege(current_user, oid, 'SELECT,INSERT,UPDATE,DELETE') AS access
      FROM pg_class
      WHERE relnamespace = 'public'::regnamespace
        AND relname IN ('InventoryWarehouse', 'InventoryStockLocation', 'InventoryArticleStockLocation', 'InventoryStockHold',
          'InventoryStockLot', 'InventoryStockTrace', 'InventoryStockTraceMovement', 'InventoryStockTraceReservation',
          'InventoryStockTransfer', 'InventoryStockTransferEvent', 'InventoryStockPolicy',
          'InventoryReplenishmentProposal', 'InventoryCountSession', 'InventoryCountLine',
          'InventoryCountEvent', 'SalesPickConfirmation')
      ORDER BY relname
    `;
    expect(grants).toEqual([
      { tableName: "InventoryArticleStockLocation", access: false },
      { tableName: "InventoryCountEvent", access: false },
      { tableName: "InventoryCountLine", access: false },
      { tableName: "InventoryCountSession", access: false },
      { tableName: "InventoryReplenishmentProposal", access: false },
      { tableName: "InventoryStockHold", access: false },
      { tableName: "InventoryStockLocation", access: false },
      { tableName: "InventoryStockLot", access: false },
      { tableName: "InventoryStockPolicy", access: false },
      { tableName: "InventoryStockTrace", access: false },
      { tableName: "InventoryStockTraceMovement", access: false },
      { tableName: "InventoryStockTraceReservation", access: false },
      { tableName: "InventoryStockTransfer", access: false },
      { tableName: "InventoryStockTransferEvent", access: false },
      { tableName: "InventoryWarehouse", access: false },
      { tableName: "SalesPickConfirmation", access: false },
    ]);
  });

  it("grants the application updates only for stock hold closure fields", async () => {
    const updates = await db.$queryRaw<{ columnName: string }[]>`
      SELECT attname AS "columnName"
      FROM pg_attribute
      WHERE attrelid = '"InventoryStockHold"'::regclass
        AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege(current_user, attrelid, attnum, 'UPDATE')
      ORDER BY attname
    `;
    expect(updates).toEqual([{ columnName: "closedAt" }, { columnName: "status" }]);
  });

  it("grants transfer progress updates and keeps transfer events append-only", async () => {
    const updates = await db.$queryRaw<{ tableName: string; columnName: string }[]>`
      SELECT table_def.relname AS "tableName", column_def.attname AS "columnName"
      FROM pg_attribute column_def
      JOIN pg_class table_def ON table_def.oid = column_def.attrelid
      WHERE table_def.relname IN ('InventoryStockTransfer', 'InventoryStockTransferEvent')
        AND table_def.relnamespace = 'public'::regnamespace
        AND column_def.attnum > 0 AND NOT column_def.attisdropped
        AND has_column_privilege(current_user, table_def.oid, column_def.attnum, 'UPDATE')
      ORDER BY table_def.relname, column_def.attname
    `;
    expect(updates).toEqual(["dispatched", "received", "returned", "status", "version"].map((columnName) => ({
      tableName: "InventoryStockTransfer", columnName,
    })));
  });

  it("permits only count progress and actual quantity updates while preserving provenance", async () => {
    const updates = await db.$queryRaw<{ tableName: string; columnName: string }[]>`
      SELECT table_def.relname AS "tableName", column_def.attname AS "columnName"
      FROM pg_attribute column_def
      JOIN pg_class table_def ON table_def.oid = column_def.attrelid
      WHERE table_def.relname IN ('InventoryCountSession', 'InventoryCountLine', 'InventoryCountEvent')
        AND table_def.relnamespace = 'public'::regnamespace
        AND column_def.attnum > 0 AND NOT column_def.attisdropped
        AND has_column_privilege(current_user, table_def.oid, column_def.attname, 'UPDATE')
      ORDER BY table_def.relname, column_def.attname
    `;
    expect(updates).toEqual([
      ...["movementId", "observedInspectionOnHand", "observedOnHand"].map((columnName) => ({
        tableName: "InventoryCountLine", columnName,
      })),
      ...["assigneeId", "countedAsOf", "round", "status", "version"].map((columnName) => ({
        tableName: "InventoryCountSession", columnName,
      })),
    ]);
  });

  it("grants planning revision and proposal closure without permitting provenance rewrites", async () => {
    const updates = await db.$queryRaw<{ tableName: string; columnName: string }[]>`
      SELECT table_def.relname AS "tableName", column_def.attname AS "columnName"
      FROM pg_attribute column_def
      JOIN pg_class table_def ON table_def.oid = column_def.attrelid
      WHERE table_def.relname IN ('InventoryStockPolicy', 'InventoryReplenishmentProposal')
        AND table_def.relnamespace = 'public'::regnamespace
        AND column_def.attnum > 0 AND NOT column_def.attisdropped
        AND has_column_privilege(current_user, attrelid, attnum, 'UPDATE')
      ORDER BY table_def.relname, column_def.attname
    `;
    expect(updates).toEqual([
      ...["closedAt", "closedBy", "purchasingDraftId", "status"].map((columnName) => ({
        tableName: "InventoryReplenishmentProposal", columnName,
      })),
      ...["maximum", "minimum", "minimumOrder", "multiple", "orderLot", "reorderPoint", "safetyStock",
        "salesWindowDays", "unitCode", "updatedAt", "updatedBy", "version"].map((columnName) => ({
        tableName: "InventoryStockPolicy", columnName,
      })),
    ]);
  });

  it("allows updating only the primary flag on Inventory category assignments", async () => {
    const updates = await db.$queryRaw<{ columnName: string }[]>`
      SELECT attname AS "columnName"
      FROM pg_attribute
      WHERE attrelid = '"InventoryArticleCategory"'::regclass
        AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege(current_user, attrelid, attnum, 'UPDATE')
      ORDER BY attname
    `;
    expect(updates).toEqual([{ columnName: "isPrimary" }]);
  });

  it("limits Inventory directory updates to editable columns and keeps auth outside business records", async () => {
    const expected = {
      ...ERP_WORKFLOW_UPDATES,
      CommerceOrderPolicy: ["policy", "version"],
      CommerceOrderMapping: ["targetId", "version"],
      CommerceLifecycleEvent: [],
      CommerceMethodRevision: [],
      CommerceLifecycleEffect: [],
      CommerceLifecycleProjection: ["digest"],
      CommerceCustomerIdentity: ["customerId", "version"],
      CommerceOrderImport: ["currentReceiptId", "customerId", "draftVersion", "externalOrderNumber", "handoffAt", "orderId", "reviewId"],
      CommerceOrderImportRevision: [],
      CommerceOrderLineLink: [],
      InventoryChannelHandoff: [],
      ErpTag: ["active", "color", "description", "name"],
      ErpTaxClass: ["active", "name", "pricePreviewTaxBasisPoints", "updatedAt", "version"],
      ErpTaxClassRate: [],
      SalesCrossBorderEvidence: [],
      InventorySetDefinition: [],
      InventorySetVersion: ["activatedAt", "activatedBy", "description", "revision", "updatedAt", "updatedBy", "validFrom", "validUntil"],
      InventorySetComponent: [],
      InventoryArticleRelation: ["active", "note", "sortOrder", "updatedAt", "updatedBy", "version"],
      InventoryArticleRelationPolicy: ["replaceKinds"],
      InventoryArticleRelationExclusion: [],
      InventoryWeeeRegistration: [],
      InventoryWeeeRegistrationRevision: [],
      InventoryEnergyScheme: [],
      InventoryRegulatoryArticleRevision: [],
      InventoryRegulatoryWeeeCoverage: [],
      InventoryRegulatoryTechnicalEvidence: [],
      InventoryCountryRuleRevision: [],
      InventoryRecallRevision: [],
      InventoryRecallArticle: [],
      InventoryProductOperationCheck: [],
      InventoryProductSafety: ["addressId", "ceMarking", "ceReason", "ceState", "contactId", "model", "partnerId", "responsibleFrom", "responsibleReason", "responsibleRole", "responsibleUntil", "updatedAt", "updatedBy", "warningReason", "warningState"],
      InventoryProductSafetyRevision: [],
      InventorySafetyWarningRevision: [],
      InventoryProductDeclaration: ["archivedAt", "archivedBy"],
      InventoryProductDeclarationArticle: [],
      InventorySafetyProfile: [],
      InventoryArticleAttribute: [
        "booleanValue",
        "numericValue",
        "textValue",
        "translations",
        "unitCode",
        "updatedAt",
        "version",
      ],
      InventoryArticleAttributeOption: [],
      InventoryArticleContent: [
        "internalDescription", "keywords", "longDescription", "name",
        "purchaseDescription", "salesDescription", "searchTerms", "seoDescription",
        "seoTitle", "shortDescription", "slug", "technicalDescription",
      ],
      InventoryCategoryContent: [
        "longDescription", "name", "seoDescription", "seoTitle", "shortDescription", "slug",
      ],
      InventoryMediaAsset: ["currentVersionId"],
      InventoryMediaAssignment: [
        "detachedAt", "main", "metadata", "posterAssetId", "posterVersionId",
        "role", "sortOrder", "updatedAt", "version", "visibility",
      ],
      InventoryMediaRelease: ["revokedAt", "revokedBy"],
      InventoryMediaVersion: [],
      InventoryVariantMediaExclusion: [],
      InventoryVariantMediaGroupPreference: [],
      InventoryVariantMediaPreference: [],
      InventoryVariantOptionImage: [],
      InventoryAttributeDefinition: [
        "active",
        "defaultValue",
        "description",
        "filterable",
        "groupId",
        "kind",
        "maxLength",
        "maxNumeric",
        "maxOptions",
        "minNumeric",
        "minOptions",
        "name",
        "precision",
        "sortOrder",
        "translatable",
        "translations",
        "unitCode",
        "updatedAt",
        "variantAxis",
        "version",
      ],
      InventoryAttributeGroup: [
        "active",
        "description",
        "name",
        "sortOrder",
        "translations",
        "updatedAt",
        "version",
      ],
      InventoryAttributeOption: [
        "active",
        "color",
        "description",
        "name",
        "sortOrder",
        "translations",
        "updatedAt",
        "version",
      ],
      InventoryCategoryAttribute: [
        "defaultValue",
        "inherit",
        "required",
        "sortOrder",
      ],
      InventoryArticleTag: [],
      InventoryVariant: [],
      InventoryVariantAttributeEmpty: [],
      InventoryVariantGroup: ["active", "name", "updatedAt", "version"],
      InventoryVariantMaster: ["brandId", "customsCode", "customsSystem", "itemGroupId", "manufacturerId", "originCountry"],
      InventoryVariantGroupCategory: [],
      InventoryVariantGroupTag: [],
      InventoryVariantMasterPolicy: ["emptyFields", "withoutGroupCategories", "withoutGroupTags"],
      InventoryVariantCategoryExclusion: [],
      InventoryVariantTagExclusion: [],
      InventoryVariantGroupContent: ["internalDescription", "keywordTerms", "keywords", "longDescription", "name", "nameTerms", "purchaseDescription", "salesDescription", "seoDescription", "seoTitle", "shortDescription", "technicalDescription", "version"],
      InventoryVariantGroupAttribute: [
        "booleanValue", "numericValue", "textValue", "translations", "unitCode", "updatedAt", "version",
      ],
      InventoryVariantGroupAttributeOption: [],
      InventoryItemGroup: [
        "active",
        "description",
        "groupNumber",
        "name",
        "sortOrder",
      ],
      BusinessPartnerAddress: [
        "city",
        "countryCode",
        "extra",
        "houseNumber",
        "isDefault",
        "kind",
        "label",
        "postalCode",
        "region",
        "street",
      ],
      BusinessPartnerContact: [
        "department", "email", "firstName", "jobTitle", "kind", "lastName",
        "mobile", "name", "phone", "preferred", "preferredChannel", "salutation", "title",
      ],
      FinancePartyNumber: [],
      FinancePartyNumberCounter: ["lastNumber"],
      FinancePaymentCondition: [
        "archivedAt", "discountBasisPoints", "discountDays", "dueDays", "installments",
        "name", "updatedAt", "validFrom", "validUntil", "version",
      ],
      SalesOfferDeliveryDetails: [],
      SalesOrderDraftCounter: ["lastNumber"],
      SalesPriceList: [],
      SalesPriceListRevision: [],
      SalesPriceRule: [],
      SalesPriceRuleRevision: [],
      SalesPricingDraft: [],
      SalesPricingDraftRevision: [],
      SalesPricingPublication: [],
      SalesPricingPublicationEntry: [],
      SalesOfferPriceEvidence: [],
      SalesArticleMarginRevision: [],
      SalesVariantPricePolicyRevision: [],
      PricingChangeSet: ["cursor", "phase", "results", "runs", "version"],
      SalesCostWatch: ["baseline", "configuration", "configuredAt", "configuredBy", "enabled", "lastCheckedAt", "lastIssue", "nextCheckAt", "reason", "requestHash", "requestId", "version"],
      SalesCostProposal: [],
      SalesCustomerProfile: [
        "active", "assignedEmployeeUserId", "customerSince", "defaultBusinessType", "defaultCurrency", "defaultPaymentMethodId", "defaultPaymentTermId", "deliveryTerms", "dispatchInstructions",
        "groupId", "industry", "legacyNumber", "legalForm", "registryAuthority", "registryCountry", "registryNumber", "territoryId", "version", "website",
      ],
      SalesCustomerGroup: ["active", "description", "name", "version"],
      SalesTerritory: ["active", "name", "version"],
      SalesCustomerNumber: ["formatPrefix", "formatVersion", "formatWidth", "lastNumber"],
      CrmPartnerNote: ["body", "redactedAt"],
      CrmPartnerTaxIdentifiers: ["nationalCountryCode", "nationalTaxNumber", "vatCountryCode", "vatNumber", "version"],
      PurchasingDeliveryTerm: ["active", "name", "terms", "version"],
      PurchasingSupplier: ["active", "agreementRevisionId", "agreementValidFrom", "agreementValidUntil", "defaultDeliveryTermId", "defaultLeadTimeDays", "defaultPaymentMethodId", "defaultPaymentTermId", "defaultPurchaseCurrency", "deliveryWeekdayMask", "dropshipCountries", "dropshipEnabled", "dropshipFeeCurrency", "dropshipFeeNetMicros", "freeFreightMinimumNetMicros", "freightCurrency", "freightNetMicros", "groupId", "legacyNumber", "legalForm", "minimumOrderNetMicros", "orderMinimumCurrency", "ownCustomerNumber", "smallOrderSurchargeNetMicros", "version", "website"],
      PurchasingSupplierGroup: ["active", "name", "version"],
      PurchasingSupplierNumber: ["formatPrefix", "formatVersion", "formatWidth", "lastNumber"],
      PurchasingSupplierSource: ["active", "dropshipCountries", "dropshipEnabled", "leadTimeDays", "packagingUnitCode", "preferred", "productUrl", "supplierLabel", "supplierSku", "supplierSkuNormalized", "version"],
      PurchasingSourcePrice: [],
      PurchasingPriceListEdition: [],
      PurchasingPriceListEntry: [],
      PurchasingManualCostRevision: [],
      LogisticsDirectFulfillment: ["cancelHash", "deliveryId", "dispatchHash", "quote", "releaseHash", "shipmentId", "state", "version"],
      PurchasingOrderDraft: [],
      PurchasingOrderDraftLine: [],
      PurchasingOrderNumber: ["lastNumber"],
      PurchasingOrder: [],
      PurchasingOrderLine: [],
      PurchasingReceipt: [],
      PurchasingReceiptLine: [],
      PurchasingOrderCancellation: [],
      PurchasingOrderCancellationLine: [],
      PurchasingSupplierReturn: [],
      PurchasingSupplierReturnLine: [],
      PurchasingReplacement: [],
      PurchasingReplacementReceipt: [],
      PurchasingImportBatch: [],
      PurchasingImportBatchRow: [],
      PurchasingImportDecision: [],
      PurchasingImportApplication: [],
      PurchasingStockPolicy: ["maxAgeMinutes"],
      PurchasingStockObservationBatch: [],
      PurchasingStockObservation: [],
      PurchasingSupplierFeedProfile: [
        "config", "configuredBy", "enabled", "fileId", "intervalMinutes", "nextFetchAt", "updatedAt", "version",
      ],
      InventoryBrand: [
        "active",
        "description",
        "logoFileId",
        "name",
        "ownerPartnerId",
        "updatedAt",
        "version",
        "website",
      ],
      InventoryManufacturer: [
        "active",
        "description",
        "displayName",
        "logoFileId",
        "responsibleUserId",
        "updatedAt",
        "version",
        "website",
      ],
      InventoryManufacturerBrand: [],
      InventoryManufacturerDocument: [
        "kind",
        "label",
        "updatedAt",
        "validFrom",
        "validUntil",
        "version",
      ],
    };
    for (const [table, columns] of Object.entries(expected)) {
      const updates = await db.$queryRaw<{ columnName: string }[]>`
        SELECT attname AS "columnName"
        FROM pg_attribute
        WHERE attrelid = ${'"' + table + '"'}::regclass
          AND attnum > 0 AND NOT attisdropped
          AND has_column_privilege(current_user, attrelid, attnum, 'UPDATE')
      `;
      expect(updates.map(({ columnName }) => columnName).sort(), table).toEqual(
        columns,
      );
      const [auth] = await authDb.$queryRaw<{ access: boolean }[]>`
        SELECT has_table_privilege(current_user, ${'"' + table + '"'}::regclass, 'SELECT,INSERT,UPDATE,DELETE') AS access
      `;
      expect(auth?.access, table).toBe(false);
    }
  });

  it("keeps the system audit log append-only for the auth role", async () => {
    const [grants] = await authDb.$queryRaw<
      { select: boolean; insert: boolean; update: boolean; delete: boolean }[]
    >`SELECT has_table_privilege(current_user, '"SystemAuditEvent"', 'SELECT') AS select,
             has_table_privilege(current_user, '"SystemAuditEvent"', 'INSERT') AS insert,
             has_table_privilege(current_user, '"SystemAuditEvent"', 'UPDATE') AS update,
             has_table_privilege(current_user, '"SystemAuditEvent"', 'DELETE') AS delete`;
    expect(grants).toEqual({
      select: true,
      insert: true,
      update: false,
      delete: false,
    });
  });

  it("grants every scoped table full access except the listed restrictions", () => {
    for (const name of SCOPED_TABLES) {
      const t = tables.find((x) => x.relname === name)!;
      expect({
        name,
        grants: [t.select, t.insert, t.update, t.delete],
      }).toEqual({
        name,
        grants: RESTRICTED_GRANTS[name] ?? [true, true, true, true],
      });
    }
  });

  it("shows no row of any readable table without a project scope", async () => {
    for (const t of tables.filter((x) => x.select)) {
      const rows = await db.$queryRawUnsafe<{ n: bigint }[]>(
        `SELECT count(*) AS n FROM "${t.relname}"`,
      );
      expect({ table: t.relname, rows: Number(rows[0]!.n) }).toEqual({
        table: t.relname,
        rows: 0,
      });
    }
  });

  it("shows each project its own seeded rows in every scoped table", async () => {
    for (const s of [a, b, c])
      for (const table of SCOPED_TABLES)
        expect({ table, rows: (await visible(s, table, s)) > 0 }).toEqual({
          table,
          rows: true,
        });
  });

  it("hides other projects' rows, in the same and in another workspace", async () => {
    for (const [viewer, target] of [
      [a, b],
      [a, c],
      [b, a],
      [c, a],
    ] as const)
      for (const table of SCOPED_TABLES)
        expect({ table, rows: await visible(viewer, table, target) }).toEqual({
          table,
          rows: 0,
        });
    const projects = await asScope(a, (tx) =>
      tx.project.count({ where: { id: { in: [b.projectId, c.projectId] } } }),
    );
    expect(projects).toBe(0);
  });

  it("hides actor-private rows from another user of the same project", async () => {
    const stranger = { ...a, userId: randomUUID() };
    for (const table of CHAT_TABLES)
      expect({ table, rows: await visible(stranger, table, a) }).toEqual({
        table,
        rows: 0,
      });
  });

  it("cannot update or delete another project's rows", async () => {
    for (const table of SCOPED_TABLES) {
      const t = tables.find((x) => x.relname === table)!;
      for (const [verb, sql] of [
        [
          "update",
          `UPDATE "${table}" SET "projectId" = "projectId" WHERE "projectId" = $1::uuid`,
        ],
        ["delete", `DELETE FROM "${table}" WHERE "projectId" = $1::uuid`],
      ] as const) {
        const result = await attempt(a, sql, b.projectId);
        if (t[verb])
          expect({ table, verb, result }).toEqual({
            table,
            verb,
            result: { count: 0 },
          });
        else
          expect({
            table,
            verb,
            denied: /permission denied/.test(result.error ?? ""),
          }).toEqual({ table, verb, denied: true });
      }
    }
    // The other project's rows are all still there.
    for (const table of SCOPED_TABLES)
      expect({ table, rows: (await visible(b, table, b)) > 0 }).toEqual({
        table,
        rows: true,
      });
  });

  it("keeps Packtisch data within the business scope and factor secrets in auth", async () => {
    const [factor] = await authDb.$queryRaw<{ allowed: boolean }[]>`
      SELECT bool_and(has_table_privilege(current_user, '"twoFactor"', verb)) AS allowed
      FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS grant_info(verb)
    `;
    expect(factor?.allowed).toBe(true);
    for (const table of PACK_TABLES) {
      const [auth] = await authDb.$queryRaw<{ allowed: boolean }[]>`
        SELECT bool_or(has_table_privilege(current_user, ${'"' + table + '"'}, verb)) AS allowed
        FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS grant_info(verb)
      `;
      expect(auth?.allowed, table).toBe(false);
      for (const target of [b, c]) {
        const [row] = await asScope(target, (tx) =>
          tx.$queryRawUnsafe<{ data: unknown }[]>(`SELECT to_jsonb(p) AS data FROM "${table}" p LIMIT 1`),
        );
        const denied = await attempt(a,
          `INSERT INTO "${table}" SELECT * FROM jsonb_populate_record(NULL::"${table}", $1::jsonb)`,
          JSON.stringify(row!.data),
        );
        expect(denied.error, table).toMatch(/row-level security policy/);
      }
    }
  });

  it("blocks foreign workflow writes across project and workspace boundaries", async () => {
    for (const target of [b, c]) {
      for (const [table, [column]] of Object.entries(ERP_WORKFLOW_UPDATES)) {
        const [row] = await asScope(target, (tx) =>
          tx.$queryRawUnsafe<{ data: unknown }[]>(
            `SELECT to_jsonb(row) AS data FROM "${table}" AS row LIMIT 1`,
          ),
        );
        expect(row, table).toBeDefined();
        const inserted = await attempt(
          a,
          `INSERT INTO "${table}" SELECT * FROM jsonb_populate_record(NULL::"${table}", $1::jsonb)`,
          JSON.stringify(row!.data),
        );
        expect(inserted.error, table).toMatch(/row-level security policy/);

        if (column) {
          const updated = await attempt(
            a,
            `UPDATE "${table}" SET "${column}" = "${column}" WHERE "projectId" = $1::uuid`,
            target.projectId,
          );
          expect(updated, table).toEqual({ count: 0 });
        }
      }
    }
  });

  it("cannot insert rows into another project", async () => {
    const bWebsite = await asScope(b, (tx) => tx.seoWebsite.findFirstOrThrow());
    const statements: [string, string, unknown[]][] = [
      [
        "SalesOrderDraftCounter",
        `INSERT INTO "SalesOrderDraftCounter" ("workspaceId", "projectId", year, "lastNumber") VALUES ($1::uuid, $2::uuid, 2027, 1)`,
        [b.workspaceId, b.projectId],
      ],
      [
        "Entity",
        `INSERT INTO "Entity" (id, "workspaceId", "projectId", kind, data, "updatedAt") VALUES ($1::uuid, $2::uuid, $3::uuid, 'missions', '{}', now())`,
        [randomUUID(), b.workspaceId, b.projectId],
      ],
      [
        "SeoWebsite",
        `INSERT INTO "SeoWebsite" (id, "workspaceId", "projectId", name, url) VALUES ($1::uuid, $2::uuid, $3::uuid, 'RLS', 'https://other.example.invalid')`,
        [randomUUID(), b.workspaceId, b.projectId],
      ],
      [
        "SeoWebsiteProperty",
        `INSERT INTO "SeoWebsiteProperty" ("workspaceId", "projectId", "websiteId", provider, "connectionId", "propertyId") VALUES ($1::uuid, $2::uuid, $3::uuid, 'google-search-console', $4::uuid, 'sc-domain:rls.example.invalid')`,
        [b.workspaceId, b.projectId, bWebsite.id, randomUUID()],
      ],
      [
        "SeoWebsiteIntelligence",
        `INSERT INTO "SeoWebsiteIntelligence" ("workspaceId", "projectId", "websiteId", "updatedBy") VALUES ($1::uuid, $2::uuid, $3::uuid, 'rls')`,
        [b.workspaceId, b.projectId, bWebsite.id],
      ],
      [
        "SeoKeyword",
        `INSERT INTO "SeoKeyword" (id, "workspaceId", "projectId", "websiteId", keyword, normalized, country, language, stage, status, "landingPages", tags, "updatedAt") VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture', 'fixture', 'DE', 'de', 'selected', 'active', '[]'::jsonb, ARRAY[]::text[], now())`,
        [randomUUID(), b.workspaceId, b.projectId, bWebsite.id],
      ],
      [
        "SeoKeywordBudget",
        `INSERT INTO "SeoKeywordBudget" ("workspaceId", "scopeKey", "projectId", "websiteId", "limitMicros") VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 10)`,
        [b.workspaceId, "website:" + bWebsite.id, b.projectId, bWebsite.id],
      ],
      [
        "SeoContentPage",
        `INSERT INTO "SeoContentPage" ("workspaceId", "projectId", "websiteId", url, "updatedAt") VALUES ($1::uuid, $2::uuid, $3::uuid, $4, now())`,
        [b.workspaceId, b.projectId, bWebsite.id, bWebsite.url + "different"],
      ],
      [
        "SeoOAuthState",
        `INSERT INTO "SeoOAuthState" (id, "workspaceId", "projectId", "userId", "stateHash", "appConnectionId", "verifierCiphertext", "verifierKeyId", "expiresAt") VALUES ($1::uuid, $2::uuid, $3::uuid, 'rls', $4, $5::uuid, 'rls', 'rls', now())`,
        [randomUUID(), b.workspaceId, b.projectId, randomUUID(), randomUUID()],
      ],
      [
        "Outbox",
        `INSERT INTO "Outbox" (id, "workspaceId", "projectId", topic, "entityId", payload) VALUES ($1::uuid, $2::uuid, $3::uuid, 'ingestion', $4::uuid, '{}')`,
        [randomUUID(), b.workspaceId, b.projectId, bEntityId],
      ],
      [
        "AuditEvent",
        `INSERT INTO "AuditEvent" (id, "workspaceId", "projectId", "actorId", action, "resourceId", metadata) VALUES ($1::uuid, $2::uuid, $3::uuid, 'rls', 'rls.cross', 'x', '{}')`,
        [randomUUID(), b.workspaceId, b.projectId],
      ],
      [
        "BudgetReservation",
        `INSERT INTO "BudgetReservation" (id, "workspaceId", "projectId", key, "amountMicros", category, state) VALUES ($1::uuid, $2::uuid, $3::uuid, $1, 1, 'rls_test', 'released')`,
        [randomUUID(), b.workspaceId, b.projectId],
      ],
      [
        "FileBlob",
        `INSERT INTO "FileBlob" (key, "workspaceId", "projectId", data) VALUES ($3, $1::uuid, $2::uuid, '\\x01')`,
        [b.workspaceId, b.projectId, `projects/${b.projectId}/knowledge/x`],
      ],
      [
        "File",
        `INSERT INTO "File" (id, "workspaceId", "projectId", "moduleId", key, mime, size, sha256, encryption, "createdBy") VALUES ($1::uuid, $2::uuid, $3::uuid, 'knowledge', $1, 'text/plain', 1, repeat('0', 64), 'aes-256-gcm/v1', 'rls')`,
        [randomUUID(), b.workspaceId, b.projectId],
      ],
      [
        "SupportTicket",
        `INSERT INTO "SupportTicket" (id, "workspaceId", "projectId", number, "inboxId", "contactId", subject, channel, "updatedAt") SELECT $1::uuid, $2::uuid, $3::uuid, 99, $4::uuid, $1::uuid, 'x', 'email', now()`,
        [randomUUID(), b.workspaceId, b.projectId, inboxes.get(b.projectId)],
      ],
      [
        "FinanceAccount",
        `INSERT INTO "FinanceAccount" (id, "workspaceId", "projectId", code, name, type) VALUES ($1::uuid, $2::uuid, $3::uuid, 'X1', 'x', 'asset')`,
        [randomUUID(), b.workspaceId, b.projectId],
      ],
      [
        "FinanceJournalEntry",
        `INSERT INTO "FinanceJournalEntry" (id, "workspaceId", "projectId", number, "entryDate", kind, "postedBy") VALUES ($1::uuid, $2::uuid, $3::uuid, '2026-000099', '2026-10-23', 'expense', 'rls')`,
        [randomUUID(), b.workspaceId, b.projectId],
      ],
      [
        "AgentWorkOrder",
        `INSERT INTO "AgentWorkOrder" (id, "workspaceId", "projectId", target, origin, "idempotencyKey", "requestedBy", allow, goal, status, "ceilingMicros") VALUES ($1::uuid, $2::uuid, $3::uuid, 'agent', 'manual', $1, '{}', '{}', 'x', 'queued', 1)`,
        [randomUUID(), b.workspaceId, b.projectId],
      ],
      [
        "AgentScheduleSlot",
        `INSERT INTO "AgentScheduleSlot" ("workspaceId", "projectId", "agentId", "plannedAt", "timeZone", "activationVersion", state, "observedAt") VALUES ($1::uuid, $2::uuid, $3::uuid, now(), 'UTC', 1, 'missed', now())`,
        [b.workspaceId, b.projectId, bEntityId],
      ],
      [
        "AgentScheduleCursor",
        `INSERT INTO "AgentScheduleCursor" ("workspaceId", "projectId", "agentId", "activationVersion", "evaluatedThrough") VALUES ($1::uuid, $2::uuid, $3::uuid, 1, now())`,
        [b.workspaceId, b.projectId, bEntityId],
      ],
      [
        "ChatConversation",
        `INSERT INTO "ChatConversation" (id, "workspaceId", "projectId", "userId", "updatedAt") VALUES ($1::uuid, $2::uuid, $3::uuid, $4, now())`,
        [randomUUID(), b.workspaceId, b.projectId, a.userId],
      ],
      [
        "ImageProvenance",
        `INSERT INTO "ImageProvenance" (id, "workspaceId", "projectId", sha256, origin, "labelState", "subjectModule", "subjectKind", "subjectId", "createdBy") VALUES ($1::uuid, $2::uuid, $3::uuid, repeat('b', 64), 'original_upload', 'not_required', 'platform', 'rls', 'rls', 'rls')`,
        [randomUUID(), b.workspaceId, b.projectId],
      ],
      [
        "AdProviderThrottle",
        `INSERT INTO "AdProviderThrottle" ("workspaceId", "projectId", scope, bucket, "windowStart") VALUES ($1::uuid, $2::uuid, 'rls', 'rls_bucket', now())`,
        [b.workspaceId, b.projectId],
      ],
      [
        "LogisticsShippingClass",
        `INSERT INTO "LogisticsShippingClass" (id, "workspaceId", "projectId", code, name, kind) VALUES ($1::uuid, $2::uuid, $3::uuid, 'FOREIGN', 'Synthetic', 'standard')`,
        [randomUUID(), b.workspaceId, b.projectId],
      ],
      [
        "LogisticsCarrier",
        `INSERT INTO "LogisticsCarrier" (id, "workspaceId", "projectId", code, name) VALUES ($1::uuid, $2::uuid, $3::uuid, 'FOREIGN', 'Synthetic')`,
        [randomUUID(), b.workspaceId, b.projectId],
      ],
      [
        "LogisticsCarrierAccount",
        `INSERT INTO "LogisticsCarrierAccount" (id, "workspaceId", "projectId", code, name, "carrierId", environment) VALUES ($1::uuid, $2::uuid, $3::uuid, 'FOREIGN', 'Synthetic', $4::uuid, 'manual')`,
        [randomUUID(), b.workspaceId, b.projectId, randomUUID()],
      ],
      [
        "LogisticsSenderProfile",
        `INSERT INTO "LogisticsSenderProfile" (id, "workspaceId", "projectId", code, name, address) VALUES ($1::uuid, $2::uuid, $3::uuid, 'FOREIGN', 'Synthetic', '{}')`,
        [randomUUID(), b.workspaceId, b.projectId],
      ],
      [
        "LogisticsShippingMethod",
        `INSERT INTO "LogisticsShippingMethod" (id, "workspaceId", "projectId", code, name, type, "senderProfileId") VALUES ($1::uuid, $2::uuid, $3::uuid, 'FOREIGN', 'Synthetic', 'pickup', $4::uuid)`,
        [randomUUID(), b.workspaceId, b.projectId, randomUUID()],
      ],
      [
        "LogisticsShipmentMethod",
        `INSERT INTO "LogisticsShipmentMethod" (id, "workspaceId", "projectId", "shipmentId", "methodId", snapshot, "creationKey") VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, '{}', 'foreign')`,
        [randomUUID(), b.workspaceId, b.projectId, randomUUID(), randomUUID()],
      ],
      [
        "LogisticsShippingZone",
        `INSERT INTO "LogisticsShippingZone" (id, "workspaceId", "projectId", code, name, countries) VALUES ($1::uuid, $2::uuid, $3::uuid, 'FOREIGN', 'Synthetic', ARRAY['DE'])`,
        [randomUUID(), b.workspaceId, b.projectId],
      ],
      [
        "LogisticsShippingRule",
        `INSERT INTO "LogisticsShippingRule" (id, "workspaceId", "projectId", code) VALUES ($1::uuid, $2::uuid, $3::uuid, 'FOREIGN')`,
        [randomUUID(), b.workspaceId, b.projectId],
      ],
      [
        "LogisticsShippingRuleRevision",
        `INSERT INTO "LogisticsShippingRuleRevision" (id, "workspaceId", "projectId", "ruleId", code, version, name, "methodId", priority, "validFrom", conditions, effect, "createdBy") VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'FOREIGN', 1, 'Synthetic', $5::uuid, 1, now(), '{}', '{}', 'rls')`,
        [randomUUID(), b.workspaceId, b.projectId, randomUUID(), randomUUID()],
      ],
      [
        "LogisticsShipmentTariff",
        `INSERT INTO "LogisticsShipmentTariff" (id, "workspaceId", "projectId", "shipmentId", "methodId", snapshot, "recordedBy") VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, '{}', 'rls')`,
        [randomUUID(), b.workspaceId, b.projectId, randomUUID(), randomUUID()],
      ],
      [
        "LogisticsPackaging",
        `INSERT INTO "LogisticsPackaging" (id, "workspaceId", "projectId", code, name, type, "innerLengthMm", "innerWidthMm", "innerHeightMm", "outerLengthMm", "outerWidthMm", "outerHeightMm", "tareGrams", "maxPayloadGrams") VALUES ($1::uuid, $2::uuid, $3::uuid, 'FOREIGN', 'Synthetic', 'carton', 10, 10, 10, 11, 11, 11, 0, 100)`,
        [randomUUID(), b.workspaceId, b.projectId],
      ],
      [
        "LogisticsPackagingPreference",
        `INSERT INTO "LogisticsPackagingPreference" (id, "workspaceId", "projectId", "articleId", "unitCode") VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'piece')`,
        [randomUUID(), b.workspaceId, b.projectId, randomUUID()],
      ],
      [
        "LogisticsShipmentPackaging",
        `INSERT INTO "LogisticsShipmentPackaging" (id, "workspaceId", "projectId", "shipmentId", "packagingId", snapshot, "selectionKey") VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, '{}', 'foreign')`,
        [randomUUID(), b.workspaceId, b.projectId, randomUUID(), randomUUID()],
      ],
      [
        "InventoryArticleLogistics",
        `INSERT INTO "InventoryArticleLogistics" (id, "workspaceId", "projectId", "articleId", "updatedBy") VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'synthetic')`,
        [randomUUID(), b.workspaceId, b.projectId, randomUUID()],
      ],
    ];
    for (const [table, sql, params] of statements) {
      const result = await attempt(a, sql, ...params);
      expect({
        table,
        error: /row-level security policy/.test(result.error ?? "")
          ? "rls"
          : (result.error ?? "inserted"),
      }).toEqual({
        table,
        error: "rls",
      });
    }
  });

  it("keeps support references inside one project, even past RLS", async () => {
    // Foreign key checks bypass row-level security, so the same-project
    // composite keys are what stop a ticket of A pointing at B's inbox.
    const result = await attempt(
      a,
      `INSERT INTO "SupportTicket" (id, "workspaceId", "projectId", number, "inboxId", "contactId", subject, channel, "updatedAt")
       SELECT $1::uuid, $2::uuid, $3::uuid, 98, $4::uuid, c.id, 'x', 'email', now()
         FROM "SupportContact" c WHERE c."projectId" = $3::uuid LIMIT 1`,
      randomUUID(),
      a.workspaceId,
      a.projectId,
      inboxes.get(b.projectId),
    );
    expect(result.error ?? "inserted").toMatch(/foreign key/);
    // Nor can an inbox of A answer from B's mailbox.
    const bound = await attempt(
      a,
      `UPDATE "SupportInbox" SET "emailConnectionId" = $1::uuid WHERE id = $2::uuid`,
      mailboxes.get(b.projectId),
      inboxes.get(a.projectId),
    );
    expect(bound.error ?? "updated").toMatch(/foreign key/);
  });

  it("keeps inventory identifiers and unit references inside one project, even past RLS", async () => {
    const localArticle = await asScope(a, (tx) =>
      tx.inventoryArticle.findFirstOrThrow({ where: { sku: "RLS" } }),
    );
    for (const target of [b, c]) {
      const foreignArticle = await asScope(target, (tx) =>
        tx.inventoryArticle.findFirstOrThrow({ where: { sku: "RLS" } }),
      );
      const identifier = await attempt(
        a,
        `INSERT INTO "InventoryArticleIdentifier" (id, "workspaceId", "projectId", "articleId", kind, value)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'internal_barcode', 'RLS-FOREIGN-IDENTIFIER')`,
        randomUUID(),
        a.workspaceId,
        a.projectId,
        foreignArticle.id,
      );
      expect(identifier.error ?? "inserted").toMatch(/foreign key/);
    }

    await asScope(b, (tx) =>
      tx.inventoryUnit.create({
        data: {
          workspaceId: b.workspaceId,
          projectId: b.projectId,
          code: "foreign-package",
          label: "Foreign package",
          dimension: "package",
        },
      }),
    );
    const conversion = await attempt(
      a,
      `INSERT INTO "InventoryArticleUnit" ("workspaceId", "projectId", "articleId", "unitCode", roles, numerator, denominator)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'foreign-package', ARRAY['packaging'], '12', '1')`,
      a.workspaceId,
      a.projectId,
      localArticle.id,
    );
    expect(conversion.error ?? "inserted").toMatch(/foreign key/);
    const localUnit = await asScope(a, (tx) =>
      tx.inventoryUnit.findFirstOrThrow(),
    );
    const mismatchedBase = await attempt(
      a,
      `INSERT INTO "InventoryArticle" (id, "workspaceId", "projectId", sku, name, unit, "baseUnitCode")
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'RLS-BASE-MISMATCH', 'RLS article', 'different-unit', $4)`,
      randomUUID(),
      a.workspaceId,
      a.projectId,
      localUnit.code,
    );
    expect(mismatchedBase.error ?? "inserted").toMatch(
      /baseUnitCode_agrees_with_unit/,
    );
  });

  it("rejects foreign manufacturer, brand and file links even within an authorized project", async () => {
    const local = await asScope(a, (tx) =>
      tx.inventoryArticle.findFirstOrThrow({ where: { sku: "RLS" } }),
    );
    for (const target of [b, c]) {
      const foreign = await asScope(target, (tx) =>
        tx.inventoryArticle.findFirstOrThrow({ where: { sku: "RLS" } }),
      );
      for (const [column, foreignId] of [
        ["manufacturerId", foreign.manufacturerId],
        ["brandId", foreign.brandId],
      ] as const) {
        expect(foreignId).toBeTruthy();
        const result = await attempt(
          a,
          `UPDATE "InventoryArticle" SET "${column}" = $1::uuid WHERE id = $2::uuid`,
          foreignId,
          local.id,
        );
        expect(result.error ?? "updated").toMatch(/foreign key/);
      }
      const foreignBrand = await asScope(target, (tx) =>
        tx.inventoryBrand.findFirstOrThrow(),
      );
      const assigned = await attempt(
        a,
        `INSERT INTO "InventoryManufacturerBrand" ("workspaceId","projectId","manufacturerId","brandId")
         VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid)`,
        a.workspaceId,
        a.projectId,
        local.manufacturerId,
        foreignBrand.id,
      );
      expect(assigned.error ?? "inserted").toMatch(/foreign key/);
      const foreignFile = await asScope(target, (tx) =>
        tx.file.findFirstOrThrow({ where: { moduleId: "inventory" } }),
      );
      const attached = await attempt(
        a,
        `INSERT INTO "InventoryManufacturerDocument" (id,"workspaceId","projectId","manufacturerId","fileId",kind,label)
         VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,'technical','inaccessible')`,
        randomUUID(),
        a.workspaceId,
        a.projectId,
        local.manufacturerId,
        foreignFile.id,
      );
      expect(attached.error ?? "inserted").toMatch(/foreign key/);
    }
  });

  it("keeps merchandise groups and article tags inside their project and domain", async () => {
    const localArticle = await asScope(a, (tx) =>
      tx.inventoryArticle.findFirstOrThrow({ where: { sku: "RLS" } }),
    );
    for (const otherScope of [b, c]) {
      const [foreignArticle, foreignTag] = await asScope(
        otherScope,
        async (tx) => [
          await tx.inventoryArticle.findFirstOrThrow({ where: { sku: "RLS" } }),
          await tx.erpTag.findFirstOrThrow({
            where: { domain: "inventory.article" },
          }),
        ],
      );
      const group = await attempt(
        a,
        `UPDATE "InventoryArticle" SET "itemGroupId" = $1::uuid WHERE id = $2::uuid`,
        foreignArticle.itemGroupId,
        localArticle.id,
      );
      expect(group.error ?? "updated").toMatch(/foreign key/);
      const tag = await attempt(
        a,
        `INSERT INTO "InventoryArticleTag" ("workspaceId","projectId","articleId","tagId")
         VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid)`,
        a.workspaceId,
        a.projectId,
        localArticle.id,
        foreignTag.id,
      );
      expect(tag.error ?? "inserted").toMatch(/foreign key/);
    }

    const outsideDomain = await attempt(
      a,
      `INSERT INTO "ErpTag" (id,"workspaceId","projectId","domain","name","color")
       VALUES ($1::uuid,$2::uuid,$3::uuid,'crm.customer','Other domain','blue')`,
      randomUUID(),
      a.workspaceId,
      a.projectId,
    );
    expect(outsideDomain.error ?? "inserted").toMatch(
      /row-level security policy/,
    );

    const otherDomainAssignment = await attempt(
      a,
      `INSERT INTO "InventoryArticleTag" ("workspaceId","projectId","articleId","tagId","domain")
       VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,'crm.customer')`,
      a.workspaceId,
      a.projectId,
      localArticle.id,
      randomUUID(),
    );
    expect(otherDomainAssignment.error ?? "inserted").toMatch(
      /check constraint/,
    );
  });

  it("keeps article attribute values and selected options inside their project", async () => {
    const local = await asScope(a, (tx) =>
      tx.inventoryArticleAttributeOption.findFirstOrThrow(),
    );
    for (const otherScope of [b, c]) {
      const foreign = await asScope(otherScope, (tx) =>
        tx.inventoryArticleAttributeOption.findFirstOrThrow(),
      );
      const link = (valueId: string, optionId: string) =>
        attempt(
          a,
          `INSERT INTO "InventoryArticleAttributeOption" ("workspaceId","projectId","valueId","definitionId","optionId",kind)
           VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,'multi')`,
          a.workspaceId,
          a.projectId,
          valueId,
          local.definitionId,
          optionId,
        );
      const foreignOption = await link(local.valueId, foreign.optionId);
      expect(foreignOption.error ?? "inserted").toMatch(
        /inv_article_attr_option_def_fkey/,
      );
      const foreignValue = await link(foreign.valueId, local.optionId);
      expect(foreignValue.error ?? "inserted").toMatch(
        /inv_article_attr_option_value_fkey/,
      );
    }
  });

  it("keeps finance references inside one project, even past RLS", async () => {
    // A payment of A cannot be booked against B's bank account.
    const result = await attempt(
      a,
      `INSERT INTO "FinancePayment" (id, "workspaceId", "projectId", date, direction, "accountId", currency, "amountMicros")
       VALUES ($1::uuid, $2::uuid, $3::uuid, '2026-10-23', 'outgoing', $4::uuid, 'USD', 1)`,
      randomUUID(),
      a.workspaceId,
      a.projectId,
      financeAccounts.get(b.projectId),
    );
    expect(result.error ?? "inserted").toMatch(/foreign key/);
  });

  it("keeps work references inside one project, even past RLS", async () => {
    // A task of A cannot belong to B's initiative.
    const result = await attempt(
      a,
      `INSERT INTO "WorkTask" (id, "workspaceId", "projectId", number, "initiativeId", title, status, "statusCategory", rank, "createdBy")
       VALUES ($1::uuid, $2::uuid, $3::uuid, 99, $4::uuid, 'x', 'todo', 'todo', 'a', 'rls')`,
      randomUUID(),
      a.workspaceId,
      a.projectId,
      workInitiatives.get(b.projectId),
    );
    expect(result.error ?? "inserted").toMatch(/foreign key/);
  });

  it("keeps issue references inside one project, even past RLS", async () => {
    // A report of A cannot be attached to B's issue.
    const result = await attempt(
      a,
      `INSERT INTO "IssueReport" (id, "workspaceId", "projectId", "issueId", "sourceKind", title, symptoms, "occurredAt", "reportedByKind")
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'manual', 'x', 'x', now(), 'user')`,
      randomUUID(),
      a.workspaceId,
      a.projectId,
      issueRows.get(b.projectId),
    );
    expect(result.error ?? "inserted").toMatch(/foreign key/);
  });

  it("keeps agent work order references inside one project, even past RLS", async () => {
    // A work order of A cannot be delegated from a work order of C (same
    // workspace) or of B (another workspace).
    for (const target of [b, c]) {
      const result = await attempt(
        a,
        `INSERT INTO "AgentWorkOrder" (id, "workspaceId", "projectId", target, origin, "idempotencyKey", "requestedBy", allow, "parentId", "rootId", depth, goal, status, "ceilingMicros")
         VALUES ($1::uuid, $2::uuid, $3::uuid, 'agent', 'agent', $1, '{}', '{}', $4::uuid, $4::uuid, 1, 'x', 'queued', 1)`,
        randomUUID(),
        a.workspaceId,
        a.projectId,
        agentWorkOrders.get(target.projectId),
      );
      expect(result.error ?? "inserted").toMatch(/foreign key/);
    }
    // Delegation stays within two levels.
    const deep = await attempt(
      a,
      `INSERT INTO "AgentWorkOrder" (id, "workspaceId", "projectId", target, origin, "idempotencyKey", "requestedBy", allow, depth, goal, status, "ceilingMicros")
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'agent', 'agent', $1, '{}', '{}', 3, 'x', 'queued', 1)`,
      randomUUID(),
      a.workspaceId,
      a.projectId,
    );
    expect(deep.error ?? "inserted").toMatch(/AgentWorkOrder_depth_check/);
  });

  it("deletes a project together with its owned rows", async () => {
    const owner = await synthetic();
    const doomed = await project(await workspace(owner), owner);
    await seed(doomed);
    await authDb.project.delete({ where: { id: doomed.projectId } });
    for (const table of PROJECT_TABLES.filter(
      (t) =>
        t.startsWith("Support") ||
        t.startsWith("Finance") ||
        t.startsWith("Work") ||
        t.startsWith("Issue") ||
        t.startsWith("Inventory") ||
        t.startsWith("BusinessPartner") ||
        t.startsWith("Social") ||
        t.startsWith("Cms") ||
        /^Ad[A-Z]/.test(t) ||
        t.startsWith("AgentSchedule") ||
        t === "AgentWorkOrder" ||
        t === "SalesOrderDraftCounter" ||
        t === "ErpTaxClassRate" ||
        ERP_WORKFLOW_TABLES.includes(t) ||
        PACK_TABLES.includes(t) ||
        t === "ProjectCompanyData",
    ))
      expect({ table, rows: await visible(doomed, table, doomed) }).toEqual({
        table,
        rows: 0,
      });
  });
});
