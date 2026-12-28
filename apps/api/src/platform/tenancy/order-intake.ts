import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { requireApiScope, type ApiPrincipal } from "../api-keys/keys.ts";
import { DomainError } from "../shared.ts";

const intake = new WeakMap<DbTx, Pick<Scope, "workspaceId" | "projectId" | "userId">>();

/** Limit catalog access to the project transaction of a validated Commerce job. */
export async function inAuthorizedOrderIntake<T>(
  tx: DbTx, principal: ApiPrincipal, work: () => Promise<T>,
): Promise<T> {
  requireApiScope(principal, "commerce:orders.write");
  if (!principal.commerceInstallationId || principal.scope.userId !== `api_key:${principal.keyId}` || intake.has(tx))
    throw new DomainError("FORBIDDEN", 403);
  intake.set(tx, principal.scope);
  try { return await work(); }
  finally { intake.delete(tx); }
}

export function authorizedOrderIntake(tx: DbTx, { workspaceId, projectId, userId }: Scope) {
  const grant = intake.get(tx);
  return grant?.workspaceId === workspaceId && grant.projectId === projectId && grant.userId === userId;
}
