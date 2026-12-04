import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { permissions } from "./permissions.ts";
export const crmModule: ServerModule = {
  id: "crm",
  version: "2.0.0",
  displayName: { en: "CRM", de: "CRM" },
  dependsOn: [],
  defaultEnabled: false,
  entityKinds: [],
  permissions,
  tables: [
    "FinanceCounterparty",
    "BusinessPartnerAddress",
    "BusinessPartnerContact",
    "CrmPartnerNote",
    "CrmPartnerTaxIdentifiers",
    "CrmCompany",
    "CrmContact",
    "ClientDocument",
    "ClientDocumentVersion",
  ],
};
