import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import {
  ERP_OUTPUT_RULE_KIND,
  ERP_PRINT_ARTIFACT_KIND,
  ERP_PRINT_JOB_KIND,
  ERP_PRINT_REQUEST_KIND,
  ERP_PRINT_ROUTE_KIND,
} from "../erp-workflows/output/kinds.ts";
import { permissions } from "./permissions.ts";

export const SALES_DOCUMENT_DISPATCH_KIND = "sales_document_dispatch";
export const SALES_XRECHNUNG_KIND = "sales_xrechnung";
export const SALES_RECURRING_TEMPLATE_KIND = "sales_recurring_template";
export const SALES_RECURRING_PERIOD_KIND = "sales_recurring_period";
export const SALES_MILESTONE_BILLING_KIND = "sales_milestone_billing_source";
export const SALES_SHIPPING_READINESS_POLICY_KIND =
  "sales_shipping_readiness_policy";

export const SALES_STOCK_REDISTRIBUTION_KIND = "sales_stock_redistribution";
export const SALES_STOCK_REDISTRIBUTION_SETTINGS_KIND = "sales_stock_redistribution_settings";

export const SALES_RESERVATION_SETTINGS_KIND = "sales_reservation_lifecycle_settings";

export const SALES_ORDER_BATCH_KIND = "sales_order_batch";

export const salesModule: ServerModule = {
  id: "sales",
  version: "2.0.0",
  displayName: { en: "Sales", de: "Vertrieb" },
  dependsOn: [],
  defaultEnabled: false,
  entityKinds: [
    { kind: SALES_RESERVATION_SETTINGS_KIND, description: "Private Sales reservation automation settings", exported: false },
    { kind: SALES_ORDER_BATCH_KIND, description: "Private user-owned Sales batch and transactional result receipts", exported: false },
    { kind: SALES_STOCK_REDISTRIBUTION_KIND, description: "Private stock redistribution processing receipt", exported: false },
    { kind: SALES_STOCK_REDISTRIBUTION_SETTINGS_KIND, description: "Private project stock redistribution settings", exported: false },
    {
      kind: SALES_DOCUMENT_DISPATCH_KIND,
      description: "Sales document dispatch approval and reconciliation",
      exported: false,
    },
    {
      kind: SALES_XRECHNUNG_KIND,
      description: "Private archived XRechnung artifact and validator result",
      exported: false,
    },
    {
      kind: SALES_RECURRING_TEMPLATE_KIND,
      description:
        "Private approved Sales recurring draft template and revisions",
      exported: false,
    },
    {
      kind: SALES_RECURRING_PERIOD_KIND,
      description: "Private Sales recurring draft period receipt",
      exported: false,
    },
    {
      kind: SALES_MILESTONE_BILLING_KIND,
      description: "Private Work acceptance bound to its native Sales billing source",
      exported: false,
    },
    {
      kind: SALES_SHIPPING_READINESS_POLICY_KIND,
      description: "Private per-order partial delivery policy for warehouse dispatch",
      exported: false,
    },
    {
      kind: ERP_OUTPUT_RULE_KIND,
      description: "Private document issuance and email automation rule",
      exported: false,
    },
    {
      kind: ERP_PRINT_ROUTE_KIND,
      description: "Private project print routing configuration",
      exported: false,
    },
    {
      kind: ERP_PRINT_JOB_KIND,
      description: "Private document print job and executor receipts",
      exported: false,
    },
    {
      kind: ERP_PRINT_ARTIFACT_KIND,
      description: "Private immutable document payload for printing",
      exported: false,
    },
    {
      kind: ERP_PRINT_REQUEST_KIND,
      description: "Private print request deduplication receipt",
      exported: false,
    },
  ],
  permissions,
  tables: [
    "FinanceIssuerRelease",
    "SalesCustomerProfile",
    "SalesPriceList",
    "SalesPriceListRevision",
    "SalesPriceRule",
    "SalesPriceRuleRevision",
    "SalesVariantPricePolicyRevision",
    "SalesPricingDraft",
    "SalesPricingDraftRevision",
    "SalesPricingPublication",
    "SalesPricingPublicationEntry",
    "SalesCustomerNumber",
    "SalesCustomerGroup",
    "SalesTerritory",
    "FinanceSaleOffer",
    "SalesOfferPriceEvidence",
    "SalesArticleMarginRevision",
    "SalesCostWatch",
    "SalesCrossBorderEvidence",
    "SalesCostProposal",
    "SalesOfferDeliveryDetails",
    "FinanceSaleOrder",
    "SalesOrderDraftCounter",
    "SalesAdvanceRequest",
    "SalesProcessProfileRevision",
    "SalesOrderProcessAssignment",
    "SalesDiscountApprovalRule",
    "SalesDeliveryFollowup",
    "ErpWorkflowDefinition",
    "ErpWorkflowVersion",
    "ErpWorkflowRun",
    "ErpWorkflowStep",
    "ErpWorkflowAttempt",
    "ErpWorkflowConflict",
    "ErpWorkflowReadiness",
    "FinanceSaleLine",
    "SalesReservationPolicy",
    "SalesReservationBinding",
    "SalesReservationAction",
    "FinanceDelivery",
    "FinanceDeliveryBatch",
    "SalesOrderReview",
    "SalesOrderReviewDecision",
    "SalesOrderReviewHold",
    "SalesOrderReviewRule",
    "SalesDeliverySource",
    "SalesServiceProof",
    "SalesImmediateSale",
    "FinanceIssuedInvoice",
    "SalesInvoiceAllocation",
    "SalesInvoiceCorrection",
    "SalesInvoiceDraft",
    "SalesInvoiceSourceFinding",
    "SalesOrderConfirmation",
    "SalesPickConfirmation",
    "SalesOrderRevision",
  ],
};
