import { shipmentProvider, returnProvider } from "./customer-objects.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { routes } from "./routes.ts";
import { productRecallTrace } from "./regulatory-recall-trace.ts";
export const logisticsContributions: ModuleContributions = {
  unavailableCode: "LOGISTICS_DISABLED",
  routes,
  productRecallTrace,
  customerObjects: [shipmentProvider, returnProvider],
  files: { privateToModule: true },
};
