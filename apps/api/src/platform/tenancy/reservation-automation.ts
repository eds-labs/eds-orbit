import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";

type Purpose = "expiry" | "redistribution";
const grants = new WeakMap<DbTx, { workspaceId: string; projectId: string; purpose: Purpose }>();

/** Called only after the native job verifies its project, module and current configuration. */
export async function inReservationAutomation<T>(
  tx: DbTx, scope: Scope, purpose: Purpose, work: () => Promise<T>,
) {
  if (scope.userId !== "worker" || scope.role !== "owner" || grants.has(tx))
    throw new DomainError("FORBIDDEN", 403);
  grants.set(tx, { workspaceId: scope.workspaceId, projectId: scope.projectId, purpose });
  try {
    return await work();
  } finally {
    grants.delete(tx);
  }
}

export function reservationAutomationPurpose(tx: DbTx, scope: Scope) {
  const grant = grants.get(tx);
  if (scope.userId !== "worker" || scope.role !== "owner" ||
    grant?.workspaceId !== scope.workspaceId || grant.projectId !== scope.projectId) return undefined;
  return grant.purpose;
}
