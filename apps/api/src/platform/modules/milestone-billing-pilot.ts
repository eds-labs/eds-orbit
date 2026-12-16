import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";

export function milestoneBillingPilotEnabled(scope: Pick<Scope, "projectId">) {
  const config = loadConfig();
  return (
    config.EXECUTION_MODE === "test" &&
    config.ENABLE_EXTERNAL_WRITES === "false" &&
    config.ORBIT_SALES_MILESTONE_PILOT_PROJECT_ID === scope.projectId
  );
}
