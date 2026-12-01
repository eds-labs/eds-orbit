import { contractReminders } from "./reminders.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { routes } from "./routes.ts";
export const contractsContributions: ModuleContributions = {
  unavailableCode: "CONTRACTS_DISABLED",
  routes,
  periodic: [contractReminders],
  userNotifications: {
    finance_contract_due: {
      label: { en: "Contract deadline", de: "Vertragsfrist" },
      emailDefault: false,
    },
  },
  files: { privateToModule: true },
};
