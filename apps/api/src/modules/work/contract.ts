/** Public Work contract. Consumers never read Work tables or import its services. */
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { projectMembership } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { DomainError } from "../../shared.ts";
import { createTask, loadTask } from "./tasks.ts";
import { userActor, assignableIds } from "./common.ts";
import { workAudience } from "./personal-tasks.ts";
import { readWorkSettings } from "./settings.ts";
import { WORK_READ, WORK_WRITE } from "./permissions.ts";
async function access(tx: DbTx, caller: Scope, write: boolean) {
  const membership = await projectMembership(caller.projectId, caller.userId);
  if (
    !membership ||
    membership.workspaceId !== caller.workspaceId ||
    !membership.role
  )
    throw new DomainError("NOT_FOUND", 404);
  const scope = moduleScope(
    {
      ...caller,
      role: membership.role,
      projectRole: membership.role,
      moduleRoles: membership.moduleRoles,
    },
    "work",
  );
  authorize(scope, write ? WORK_WRITE : WORK_READ);
  await assertModuleEnabled(tx, scope, "work");
  await workAudience(tx, scope);
  return scope;
}
/** Optional integrations may omit task creation, never bypass a failed permission. */
export async function workTaskAvailable(
  tx: DbTx,
  scope: Scope,
  assigneeUserId?: string,
) {
  try {
    const target = await access(tx, scope, true);
    return !assigneeUserId || (await assignableIds(target)).has(assigneeUserId);
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return false;
    throw error;
  }
}
/** Source owner serializes its stable record and stores taskId in this same transaction. */
export async function createWorkTask(
  tx: DbTx,
  caller: Scope,
  input: { title: string; assigneeUserId?: string; dueDate?: string | null },
  originPath?: string,
) {
  const scope = await access(tx, caller, true);
  return createTask(
    tx,
    scope,
    input,
    userActor(scope),
    "import",
    originPath ? { originPath } : {},
  );
}
export async function workTaskEvidence(tx: DbTx, caller: Scope, id: string) {
  const scope = await access(tx, caller, false);
  const task = await loadTask(tx, scope, id);
  const settings = (await readWorkSettings(tx, scope)).settings;
  return {
    id: task.id,
    complete: settings.workflow.statuses.some(
      (s) => s.key === task.status && s.category === "done",
    ),
    changes: await tx.workEvent.findMany({
      where: { projectId: scope.projectId, taskId: id },
      orderBy: { createdAt: "asc" },
    }),
  };
}
