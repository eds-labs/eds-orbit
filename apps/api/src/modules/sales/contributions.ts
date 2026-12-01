import { offerProvider } from "./customer-objects.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { routes } from "./routes.ts";
export const salesContributions: ModuleContributions = {
  unavailableCode: "SALES_DISABLED",
  routes,
  customerObjects: [offerProvider],
  files: { privateToModule: true },
};
