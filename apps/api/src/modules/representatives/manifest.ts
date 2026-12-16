import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { permissions } from "./permissions.ts";

export const representativesModule: ServerModule = {
  id: "representatives",
  version: "1.0.0",
  displayName: { en: "Representatives", de: "Vertreter" },
  dependsOn: [],
  defaultEnabled: false,
  permissions,
  entityKinds: [],
  tables: ["RepresentativeAssignmentRevision", "RepresentativeEventReceipt"],
};
