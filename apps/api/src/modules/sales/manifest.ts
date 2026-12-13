import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { permissions } from "./permissions.ts";
export const salesModule: ServerModule = {
  id: "sales",
  version: "2.0.0",
  displayName: { en: "Sales", de: "Vertrieb" },
  dependsOn: [],
  defaultEnabled: false,
  entityKinds: [
    {
      kind: "sales_document_dispatch",
      description: "Sales document dispatch approval and reconciliation",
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
    "FinanceSaleLine",
    "FinanceDelivery",
    "SalesDeliverySource",
    "FinanceIssuedInvoice",
    "SalesInvoiceAllocation",
    "SalesInvoiceDraft",
    "SalesInvoiceSourceFinding",
    "SalesOrderConfirmation",
    "SalesOrderRevision",
  ],
};
