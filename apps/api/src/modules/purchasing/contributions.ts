import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { routes } from "./routes.ts";
import { purchasingPartnerExtension } from "./suppliers.ts";

export const purchasingContributions: ModuleContributions = {
  unavailableCode: "PURCHASING_DISABLED",
  routes,
  businessPartnerExtension: purchasingPartnerExtension,
};
