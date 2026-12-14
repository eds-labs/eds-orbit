import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";

export const F06_ADVANCE_PROFILE_VERSION = "f06-v1";

export function f06AdvanceProfileEnabled(
  scope: Pick<Scope, "projectId">,
): boolean {
  const config = loadConfig();
  return (
    config.EXECUTION_MODE === "test" &&
    config.ORBIT_F06_ADVANCES_PROJECT_ID === scope.projectId
  );
}
