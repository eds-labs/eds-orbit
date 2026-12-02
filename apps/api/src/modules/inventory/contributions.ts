import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { routes } from "./routes.ts";
import { INVENTORY_MEDIA_DELIVERY_SCOPE } from "./media-file-routes.ts";
export const inventoryContributions: ModuleContributions = {
  unavailableCode: "INVENTORY_DISABLED",
  routes,

  files: { privateToModule: true },
  apiScopes: [{
    key: INVENTORY_MEDIA_DELIVERY_SCOPE,
    access: "read",
    description: { en: "Read approved ERP media versions", de: "Freigegebene ERP-Medienversionen lesen" },
  }],
};
