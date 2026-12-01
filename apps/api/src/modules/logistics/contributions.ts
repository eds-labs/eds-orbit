import { shipmentProvider, returnProvider } from "./customer-objects.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { routes } from "./routes.ts";
export const logisticsContributions: ModuleContributions = {
  unavailableCode: "LOGISTICS_DISABLED",
  routes,
  customerObjects: [shipmentProvider, returnProvider],
  files: { privateToModule: true },
};
