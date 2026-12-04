import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";

/** This narrow check is for an already authorized committing module. */
export async function requireCommercialPartner(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  id: string,
) {
  const identity = await tx.financeCounterparty.findFirst({
    where: { workspaceId, projectId, id },
    select: { id: true, name: true, blockedAt: true },
  });
  if (!identity) throw new DomainError("PARTNER_NOT_FOUND", 404);
  if (identity.blockedAt) throw new DomainError("PARTNER_BLOCKED", 409);
  return { id: identity.id, name: identity.name };
}

/** Filter blocked partners before paging candidates for a new purchase order. */
export function commercialPartnerIdentityProjection({
  workspaceId,
  projectId,
}: Scope) {
  return Prisma.sql`SELECT id, name FROM "FinanceCounterparty"
    WHERE "workspaceId" = ${workspaceId}::uuid AND "projectId" = ${projectId}::uuid
      AND "blockedAt" IS NULL`;
}
