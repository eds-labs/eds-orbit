import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import type { OfferContext } from "../../../../../packages/schemas/src/sales-offer-context.ts";
import {
  companyReference,
  offerCompanyLinkProjection,
  partnerIdentityProjection,
} from "../crm/contract.ts";

export const legacyOfferCustomer = z.strictObject({
  companyId: z.uuid().describe("Existing CRM company reference"),
});
export const nativeOfferCustomer = z.strictObject({
  customerId: z.uuid().describe("Native Sales customer profile reference"),
});
export const offerCustomerQuery = z
  .strictObject({
    companyId: legacyOfferCustomer.shape.companyId.optional(),
    customerId: nativeOfferCustomer.shape.customerId.optional(),
  })
  .pipe(z.union([legacyOfferCustomer, nativeOfferCustomer]));

export async function nativeOfferPartnerId(tx: DbTx, s: Scope, id: string) {
  const profile = await tx.salesCustomerProfile.findFirst({
    where: { workspaceId: s.workspaceId, projectId: s.projectId, id },
    select: { partnerId: true },
  });
  if (!profile) throw new DomainError("NOT_FOUND", 404);
  return profile.partnerId;
}

export async function offerCustomerPartnerId(
  tx: DbTx,
  s: Scope,
  reference: z.output<typeof offerCustomerQuery>,
) {
  return "customerId" in reference
    ? nativeOfferPartnerId(tx, s, reference.customerId)
    : (await companyReference(tx, s, reference.companyId)).counterpartyId;
}

export function offerCustomerDirectory(tx: DbTx, s: Scope) {
  return tx.$queryRaw<OfferContext["customers"]>`
    SELECT customer.id AS "customerId", company.id AS "companyId",
           partner.name, customer.number, customer."formattedNumber"
    FROM "SalesCustomerProfile" customer
    JOIN (${partnerIdentityProjection(s)}) partner ON partner.id = customer."partnerId"
    LEFT JOIN (${offerCompanyLinkProjection(s)}) company
      ON company."counterpartyId" = customer."partnerId"
    WHERE customer."workspaceId" = ${s.workspaceId}::uuid
      AND customer."projectId" = ${s.projectId}::uuid
    ORDER BY partner.name, customer.id`;
}
