import { meetingReminders } from "./meeting-reminders.ts";
import { notifications } from "./notifications.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { routes } from "./routes.ts";
export const collaborationContributions: ModuleContributions = {
  unavailableCode: "COLLABORATION_DISABLED",
  routes,
  periodic: [meetingReminders],
  userNotifications: notifications,
};
