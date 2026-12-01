import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { DomainError } from "../shared.ts";
import { entitlementsFor } from "./entitlements.ts";

/** Counts all organization members (including banned accounts), never invites.
 * Existing members need no new seat. All admission paths serialize with the
 * existing workspace lock; revoked proof cannot admit new members. The initial
 * owner of an empty, unlicensed organization bootstraps license administration.
 */
export async function assertOrganizationMemberLimit(
  tx: DbTx, workspaceId: string, userId: string, bootstrapOwner = false,
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"orbit:workspace:" + workspaceId}, 0))`;
  if (await tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } })) return;
  const count = await tx.workspaceMember.count({ where: { workspaceId } });
  if (bootstrapOwner && count === 0 && !(await tx.organizationEntitlement.findUnique({ where: { workspaceId } }))) return;
  const rights = await entitlementsFor(workspaceId, tx);
  const maximum = rights.limits && Object.hasOwn(rights.limits, "membersMax") ? rights.limits.membersMax : 0;
  if (maximum === null) return;
  if (maximum === undefined || !Number.isSafeInteger(maximum) || maximum < 0 || count >= maximum)
    throw new DomainError("ORGANIZATION_MEMBER_LIMIT", 403);
}
