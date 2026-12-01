import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { permissions } from "./permissions.ts";
export const assetsModule: ServerModule = {
  id: "assets",
  version: "1.0.0",
  displayName: { en: "Assets", de: "Betriebsmittel" },
  dependsOn: [],
  defaultEnabled: false,
  entityKinds: [],
  tables: ["WorkEquipment", "WorkEquipmentEvent"],
  permissions,
};
