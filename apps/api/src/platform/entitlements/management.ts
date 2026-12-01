import { z } from "zod";
import { authDb, type DbTx, type Prisma } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { canonical, DomainError } from "../shared.ts";
import { systemAudit } from "../administration/audit.ts";
import { entitlementsFor } from "./entitlements.ts";
import { verifyLicenseEvidence } from "./evidence.ts";

type Actor = { workspaceId: string; userId: string };
async function owner(tx: Pick<DbTx, "workspaceMember" | "user">, actor: Actor) {
  const [member, user] = await Promise.all([
    tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId: actor.userId } } }),
    tx.user.findUnique({ where: { id: actor.userId }, select: { banned: true } }),
  ]);
  if (member?.role !== "owner" || !user || user.banned) throw new DomainError("FORBIDDEN", 403);
}
const candidate = z.strictObject({ keyId: z.string().max(100), payload: z.string().max(131072), signature: z.string().max(512) });

/** Import is not a purchase or activation. Only a trusted issuer can grant rights. */
export async function installLicenseEvidence(actor: Actor, raw: unknown) {
  await owner(authDb, actor);
  const evidence = candidate.parse(raw);
  const config = loadConfig();
  let revision: number;
  let keys: Record<string, string>;
  try {
    revision = z.number().int().positive().parse(JSON.parse(evidence.payload).revision);
    keys = JSON.parse(config.ORBIT_LICENSE_PUBLIC_KEYS ?? "{}");
  } catch { throw new DomainError("LICENSE_EVIDENCE_INVALID", 422); }
  if (!verifyLicenseEvidence(evidence, { workspaceId: actor.workspaceId, installationId: config.ORBIT_INSTALLATION_ID, revision, revokedAt: null }, keys)) throw new DomainError("LICENSE_EVIDENCE_INVALID", 422);
  const { lockWorkspace } = await import("../administration/memberships.ts");
  await authDb.$transaction(async (tx) => {
    await lockWorkspace(tx, actor.workspaceId);
    await owner(tx, actor);
    const prior = await tx.organizationEntitlement.findUnique({ where: { workspaceId: actor.workspaceId } });
    if (prior && prior.revision >= revision) {
      if (prior.revision === revision && !prior.revokedAt && canonical(prior.evidence) === canonical(evidence)) return;
      throw new DomainError("LICENSE_REVISION_CONFLICT", 409);
    }
    await tx.organizationEntitlement.upsert({
      where: { workspaceId: actor.workspaceId },
      create: { workspaceId: actor.workspaceId, revision, evidence: evidence as Prisma.InputJsonValue },
      update: { revision, evidence: evidence as Prisma.InputJsonValue, revokedAt: null },
    });
    await systemAudit({ actorId: actor.userId, action: "organization.license.installed", targetType: "workspace", targetId: actor.workspaceId, workspaceId: actor.workspaceId, metadata: { revision, keyId: evidence.keyId } }, tx);
  });
  return (await entitlementsFor(actor.workspaceId)).license;
}

/** Revocation is durable and wins over cached evidence and grace until a newer grant is imported. */
export async function revokeLicenseEvidence(actor: Actor, expectedRevision: number) {
  const { lockWorkspace } = await import("../administration/memberships.ts");
  await authDb.$transaction(async (tx) => {
    await lockWorkspace(tx, actor.workspaceId);
    await owner(tx, actor);
    const prior = await tx.organizationEntitlement.findUnique({ where: { workspaceId: actor.workspaceId } });
    if (!prior || prior.revision !== expectedRevision) throw new DomainError("LICENSE_REVISION_CONFLICT", 409);
    if (prior.revokedAt) return;
    await tx.organizationEntitlement.update({ where: { workspaceId: actor.workspaceId }, data: { revokedAt: new Date() } });
    await systemAudit({ actorId: actor.userId, action: "organization.license.revoked", targetType: "workspace", targetId: actor.workspaceId, workspaceId: actor.workspaceId, metadata: { revision: expectedRevision } }, tx);
  });
}
