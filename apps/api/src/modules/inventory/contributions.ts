import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { routes } from "./routes.ts";
export const inventoryContributions: ModuleContributions = {
  unavailableCode: "INVENTORY_DISABLED",
  routes,

  files: { privateToModule: true },
};
