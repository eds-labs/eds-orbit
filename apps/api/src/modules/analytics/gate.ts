import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
export const analyticsSwitchedOn = () =>
  loadConfig().ORBIT_ANALYTICS === "true";
export async function requireAnalyticsAccess(
  tx: DbTx,
  scope: Scope,
  permission: PermissionDef,
) {
  authorize(moduleScope(scope, "analytics"), permission);
  await assertModuleEnabled(tx, scope, "analytics");
}
