import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { permissions } from "./permissions.ts";

export const SALES_DOCUMENT_DISPATCH_KIND = "sales_document_dispatch";
export const SALES_XRECHNUNG_KIND = "sales_xrechnung";

export const salesModule: ServerModule = {
  id: "sales",
  version: "2.0.0",
  displayName: { en: "Sales", de: "Vertrieb" },
  dependsOn: [],
  defaultEnabled: false,
  entityKinds: [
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
  ],
  permissions,
  tables: [
    "FinanceIssuerRelease",
    "SalesCustomerProfile",
    "SalesCustomerNumber",
    "SalesCustomerGroup",
    "SalesTerritory",
    "FinanceSaleOffer",
    "SalesOfferDeliveryDetails",
    "FinanceSaleOrder",
    "SalesAdvanceRequest",
    "SalesProcessProfileRevision",
    "SalesOrderProcessAssignment",
    "SalesDiscountApprovalRule",
    "SalesDeliveryFollowup",
    "FinanceSaleLine",
    "FinanceDelivery",
    "FinanceDeliveryBatch",
    "SalesDeliverySource",
    "SalesServiceProof",
    "SalesImmediateSale",
    "FinanceIssuedInvoice",
    "SalesInvoiceAllocation",
    "SalesInvoiceCorrection",
    "SalesInvoiceDraft",
    "SalesInvoiceSourceFinding",
    "SalesOrderConfirmation",
    "SalesOrderRevision",
  ],
};
