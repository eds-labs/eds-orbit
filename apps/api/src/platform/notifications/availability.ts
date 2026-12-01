import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../shared.ts";
import { assertModuleEnabled } from "../modules/enforcement.ts";
import { actorScope } from "../tenancy/member-scope.ts";
import { effectiveRole } from "../tenancy/module-roles.ts";

/** Platform security/administration notices survive business-license changes. */
export async function notificationModuleAvailable(
  tx: DbTx,
  scope: Scope,
  owner: string,
) {
  if (owner === "platform") return true;
  try {
    await assertModuleEnabled(tx, scope, owner);
    return true;
  } catch (error) {
    if (
      error instanceof DomainError &&
      ([403, 404].includes(error.status) ||
        error.code === "MODULE_DEPENDENCY_DISABLED")
    )
      return false;
    throw error;
  }
}

/** Recheck the recipient after queue/collection waits, without inheriting a source role. */
export async function notificationRecipientAvailable(
  tx: DbTx,
  scope: Scope,
  owner: string,
) {
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  return (
    !!actor &&
    effectiveRole(actor, owner) !== "none" &&
    (await notificationModuleAvailable(tx, actor, owner))
  );
}
