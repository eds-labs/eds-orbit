import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import { audit, DomainError } from "../shared.ts";
import { actorScope } from "../tenancy/member-scope.ts";
import { moduleScope } from "../tenancy/module-roles.ts";
import { authorize } from "../tenancy/permissions.ts";
import { registeredPermission, registeredRegistry } from "./contributions.ts";

/**
 * A deliberately small recovery interface. Only immutable released documents
 * and a module's established data export may use it. Reconciliation may only
 * look up/settle a durable, previously transmitted effect under its original
 * idempotency key; the callback must prove that state before contacting a provider.
 * It is not a request flag,
 * and no normal route/tool/worker is made eligible by its HTTP method.
 * The owning callback must still authorize the exact object and release state.
 */
export async function withModuleRecovery<T>(
  tx: DbTx,
  scope: Scope,
  request: {
    moduleId: string;
    operation: "document.read" | "data.export" | "external.reconcile";
    objectId: string;
    permission: PermissionDef;
  },
  read: (current: Scope) => Promise<T>,
): Promise<T> {
  const module = registeredRegistry().modules.find((m) => m.id === request.moduleId);
  const permission = registeredPermission(request.permission.key);
  if (!module || !permission || !module.permissions.some((p) => p.key === permission.key)) throw new DomainError("RECOVERY_NOT_AVAILABLE", 404);
  const member = await actorScope(scope.workspaceId, scope.projectId, scope.userId);
  if (!member) throw new DomainError("NOT_FOUND", 404);
  const current = moduleScope(member, request.moduleId);
  authorize(current, permission);
  const result = await read(current);
  await audit(tx, current, request.operation === "external.reconcile" ? "module.recovery_reconcile" : "module.recovery_read", request.objectId, { moduleId: request.moduleId, operation: request.operation });
  return result;
}
