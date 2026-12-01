import { timeAvailability } from "./time-availability.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { routes } from "./routes.ts";
export const hrContributions: ModuleContributions = {
  unavailableCode: "HR_DISABLED",
  routes,
  timeAvailability,
};
