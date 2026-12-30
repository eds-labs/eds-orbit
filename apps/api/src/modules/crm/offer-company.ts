import { randomUUID } from "node:crypto";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";

/** CSV external keys are trimmed. A leading tab keeps the provisional key
 * outside that namespace while preserving the existing unique constraint. */
export const provisionalOfferCompanyKey = (partnerId: string) =>
  `\tSales partner ${partnerId}`;

export function findOfferCompanyForPartner(tx: DbTx, s: Scope, partnerId: string) {
  return tx.crmCompany.findFirst({
    where: { workspaceId: s.workspaceId, projectId: s.projectId, counterpartyId: partnerId },
    select: { id: true, counterpartyId: true },
  });
}

/** Sales calls this inside its locked project transaction, after resolving a
 * scoped customer profile. Existing documents keep their company reference. */
export async function offerCompanyForPartner(tx: DbTx, s: Scope, partnerId: string) {
  const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
  const existing = await findOfferCompanyForPartner(tx, s, partnerId);
  if (existing) return existing;
  const partner = await tx.financeCounterparty.findFirst({
    where: { ...tenant, id: partnerId },
    select: { id: true, name: true },
  });
  if (!partner) throw new DomainError("NOT_FOUND", 404);
  return tx.crmCompany.create({
    data: {
      ...tenant,
      id: randomUUID(),
      counterpartyId: partner.id,
      name: partner.name,
      externalKey: provisionalOfferCompanyKey(partner.id),
    },
    select: { id: true, counterpartyId: true },
  });
}

/** Only an identity link, used to remove duplicate Sales directory choices. */
export function offerCompanyLinkProjection(s: Scope) {
  return Prisma.sql`SELECT id, name, "counterpartyId" FROM "CrmCompany"
    WHERE "workspaceId" = ${s.workspaceId}::uuid AND "projectId" = ${s.projectId}::uuid`;
}
