import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { permissions } from "./permissions.ts";
export const collaborationModule: ServerModule = {
  id: "collaboration",
  version: "1.0.0",
  displayName: { en: "Collaboration", de: "Zusammenarbeit" },
  dependsOn: [],
  defaultEnabled: false,
  entityKinds: [],
  tables: [
    "WorkMeetingSeries",
    "WorkMeetingSession",
    "WorkMeetingDecision",
    "WorkChatRoom",
    "WorkChatMessage",
  ],
  permissions,
};
