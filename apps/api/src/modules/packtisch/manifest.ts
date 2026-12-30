import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";

export const packtischModule: ServerModule = {
  id: "packtisch",
  version: "1.0.0",
  displayName: { en: "Pack station", de: "Packtisch" },
  dependsOn: ["sales", "inventory", "logistics"],
  defaultEnabled: false,
  entityKinds: [],
  permissions: [],
  tables: [
    "PackWorkstation",
    "PackDevice",
    "PackStationGrant",
    "PackPilotRoute",
    "PackTask",
    "PackSession",
    "PackPieceShipment",
    "PackReceipt",
  ],
};
