import { actorScope } from "../tenancy/member-scope.ts";
import { authorize, PROJECT_READ } from "../tenancy/permissions.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError, publicEntity } from "../shared.ts";
import { unexportedKinds } from "../modules/contributions.ts";
import { hiddenKinds } from "../tenancy/module-roles.ts";

/**
 * The project export (WP1.8): every entity in its public projection, except
 * the kinds their owner declares `exported: false` (credentials, OAuth state,
 * evidence), and the kinds of modules the member has no access to (WP4.5).
 */
export async function exportProject(tx: DbTx, scope: Scope) {
  return {
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    entities: (
      await tx.entity.findMany({
        where: {
          projectId: scope.projectId,
          kind: { notIn: [...unexportedKinds(), ...hiddenKinds(scope)] },
        },
      })
    ).map(publicEntity),
  };
}

/**
 * Explicit platform recovery policy: current members retain the historical
 * public project export after license expiry/deactivation. Never includes
 * unexported kinds, secret projections or modules explicitly denied to them.
 * Module-specific financial/document recovery remains with those owners.
 */
export async function exportProjectForRecovery(tx: DbTx, scope: Scope) {
  const current = await actorScope(scope.workspaceId, scope.projectId, scope.userId);
  if (!current) throw new DomainError("NOT_FOUND", 404);
  authorize(current, PROJECT_READ);
  const result = await exportProject(tx, current);
  await audit(tx, current, "platform.recovery_export", current.projectId, {
    policy: "project.public-export", entityCount: result.entities.length,
  });
  return result;
}
