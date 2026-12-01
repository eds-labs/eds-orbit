import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { permissions } from "./permissions.ts";
export const hrModule: ServerModule = {
  id: "hr",
  version: "1.0.0",
  displayName: { en: "Hr", de: "Personal" },
  dependsOn: [],
  defaultEnabled: false,
  entityKinds: [],
  tables: [
    "WorkHrGrant",
    "WorkEmployee",
    "WorkAttendance",
    "WorkTimeCorrection",
    "WorkAbsence",
  ],
  permissions,
};
