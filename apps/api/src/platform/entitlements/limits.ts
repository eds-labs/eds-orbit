import { authDb, scopedRead, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../shared.ts";

/**
 * Count-only organization quota over existing project-owned entities. The
 * caller's transaction holds the quota lock until its insert commits. Other
 * projects are read through FORCE RLS, without acquiring their writer locks.
 * Try-lock avoids exhausting the connection pool with project writers waiting
 * for one quota winner, which itself needs a read connection. Contenders retry.
 */
export async function assertOrganizationEntityLimit(
  tx: DbTx,
  scope: Scope,
  quota: { key: string; kind: string; maximum: number | null },
) {
  if (quota.maximum === null) return;
  if (!Number.isSafeInteger(quota.maximum) || quota.maximum < 0) throw new DomainError("ENTITLEMENT_LIMIT_INVALID", 403);
  const [lock] = await tx.$queryRaw<Array<{ locked: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtextextended(${`orbit:quota:${scope.workspaceId}:${quota.key}`}, 0)) AS locked`;
  if (!lock?.locked) throw new DomainError("ENTITLEMENT_LIMIT_BUSY", 409);
  let count = await tx.entity.count({ where: { workspaceId: scope.workspaceId, projectId: scope.projectId, kind: quota.kind } });
  if (count >= quota.maximum) throw new DomainError("ENTITLEMENT_LIMIT_EXCEEDED", 403);
  const projects = await authDb.project.findMany({ where: { workspaceId: scope.workspaceId, id: { not: scope.projectId } }, select: { id: true } });
  for (const project of projects) {
    count += await scopedRead(scope.workspaceId, project.id, (readTx) => readTx.entity.count({ where: { workspaceId: scope.workspaceId, projectId: project.id, kind: quota.kind } }));
    if (count >= quota.maximum) throw new DomainError("ENTITLEMENT_LIMIT_EXCEEDED", 403);
  }
}
