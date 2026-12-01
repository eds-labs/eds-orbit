import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { routes } from "./routes.ts";
export const qualityContributions: ModuleContributions = {
  unavailableCode: "QUALITY_DISABLED",
  routes,
};
