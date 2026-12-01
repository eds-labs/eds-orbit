import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { permissions } from "./permissions.ts";
export const qualityModule: ServerModule = {
  id: "quality",
  version: "1.0.0",
  displayName: { en: "Quality", de: "Qualität" },
  dependsOn: [],
  defaultEnabled: false,
  entityKinds: [],
  tables: ["WorkInstructionRevision", "WorkQualityCheck", "WorkQualityMeasure"],
  permissions,
};
