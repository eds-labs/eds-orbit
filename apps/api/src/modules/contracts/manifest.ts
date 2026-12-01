import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { permissions } from "./permissions.ts";
export const contractsModule: ServerModule = {
  id: "contracts",
  version: "2.0.0",
  displayName: { en: "Contracts", de: "Verträge" },
  dependsOn: [],
  defaultEnabled: false,
  entityKinds: [],
  permissions,
  tables: [
    "FinanceContract",
    "FinanceContractRevision",
    "FinanceSubscription",
    "FinanceLicenseSeat",
    "FinanceSubscriptionPeriod",
  ],
};
