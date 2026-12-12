import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { permissions } from "./permissions.ts";
export const salesModule: ServerModule = {
  id: "sales",
  version: "2.0.0",
  displayName: { en: "Sales", de: "Vertrieb" },
  dependsOn: [],
  defaultEnabled: false,
  entityKinds: [],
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
    "SalesInvoiceSourceFinding",
    "SalesOrderConfirmation",
    "SalesOrderRevision",
  ],
};
