import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { routes } from "./routes.ts";
export const customer_portalContributions: ModuleContributions = {
  unavailableCode: "CUSTOMER_PORTAL_DISABLED",
  routes,

  files: { privateToModule: true },
};
