import type { UserNotificationKind } from "../../platform/notifications/members.ts";
const label = (en: string, de: string) => ({ en, de });
export const notifications: Readonly<Record<string, UserNotificationKind>> = {
  work_equipment_due: {
    label: { en: "Equipment maintenance", de: "Betriebsmittelwartung" },
    emailDefault: false,
  },
};
