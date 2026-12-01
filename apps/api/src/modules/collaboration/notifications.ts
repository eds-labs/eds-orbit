import type { UserNotificationKind } from "../../platform/notifications/members.ts";
const label = (en: string, de: string) => ({ en, de });
export const notifications: Readonly<Record<string, UserNotificationKind>> = {
  work_meeting_invited: {
    label: label("Meeting invitation", "Termineinladung"),
    emailDefault: false,
  },
  work_meeting_due: {
    label: label("Meeting reminder", "Terminerinnerung"),
    emailDefault: false,
  },
  work_chat_mentioned: {
    label: label("Team chat mention", "Erwähnung im Team-Chat"),
    emailDefault: false,
  },
};
