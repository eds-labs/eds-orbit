import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { permissions } from "./permissions.ts";
export const customer_portalModule: ServerModule = {
  id: "customer-portal",
  version: "2.0.0",
  displayName: { en: "Customer Portal", de: "Kundenportal" },
  dependsOn: [],
  defaultEnabled: false,
  entityKinds: [],
  permissions,
  tables: ["CustomerPortalMember", "CustomerPortalGrant"],
};
