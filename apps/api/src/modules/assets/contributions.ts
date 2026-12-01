import { equipmentReminders } from "./reminders.ts";
import { notifications } from "./notifications.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { routes } from "./routes.ts";
export const assetsContributions: ModuleContributions = {
  unavailableCode: "ASSETS_DISABLED",
  routes,
  periodic: [equipmentReminders],
  userNotifications: notifications,
};
