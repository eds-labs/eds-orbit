import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import type {
  SalesCustomerSearchView,
  salesCustomerSearchQuery,
} from "../../../../../packages/schemas/src/sales-draft-search.ts";
import type { OfferContext } from "../../../../../packages/schemas/src/sales-offer-context.ts";
import {
  companyReference,
  offerCompanyLinkProjection,
  partnerIdentityProjection,
  salesPartnerCityProjection,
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

/** Native customer profiles win over their linked legacy company. */
export async function searchOfferCustomers(
  tx: DbTx,
  s: Scope,
  {
    q,
    page,
    pageSize,
    customerId,
    companyId,
    includeCompanies,
  }: z.output<typeof salesCustomerSearchQuery>,
): Promise<SalesCustomerSearchView> {
  const exact = customerId || companyId;
  const references = customerId
    ? Prisma.sql`AND customer.id = ${customerId}::uuid`
    : companyId
      ? Prisma.sql`AND company.id = ${companyId}::uuid`
      : Prisma.empty;
  const permitsCompany = includeCompanies === "true" || companyId !== undefined;
  const names = Prisma.sql`COALESCE(partner.name, company.name)`;
  const numberMatch = Prisma.sql`(customer.number::text = ${q} OR upper(customer."formattedNumber") = upper(${q}) OR upper(customer."legacyNumber") = upper(${q}))`;
  const search =
    q && !exact
      ? Prisma.sql`AND (
    ${numberMatch}
    OR strpos(lower(customer.number::text), lower(${q})) > 0
    OR strpos(lower(customer."formattedNumber"), lower(${q})) > 0
    OR strpos(lower(customer."legacyNumber"), lower(${q})) > 0
    OR strpos(lower(partner.name), lower(${q})) > 0
    OR strpos(lower(company.name), lower(${q})) > 0
    OR strpos(lower(address.city), lower(${q})) > 0
  )`
      : Prisma.empty;
  const rank =
    q && !exact
      ? Prisma.sql`CASE WHEN ${numberMatch} THEN 0 WHEN lower(${names}) = lower(${q}) THEN 1 ELSE 2 END,`
      : Prisma.empty;
  const rows = await tx.$queryRaw<SalesCustomerSearchView["items"]>`
    SELECT customer.id AS "customerId", company.id AS "companyId", ${names} AS name,
           customer.number, customer."formattedNumber", address.city
    FROM (${partnerIdentityProjection(s)}) partner
    LEFT JOIN "SalesCustomerProfile" customer ON customer."partnerId" = partner.id
      AND customer."workspaceId" = ${s.workspaceId}::uuid AND customer."projectId" = ${s.projectId}::uuid
    LEFT JOIN (${offerCompanyLinkProjection(s)}) company ON company."counterpartyId" = partner.id
    LEFT JOIN LATERAL (${salesPartnerCityProjection(s, Prisma.sql`partner.id`, exact ? "" : q)}) address ON true
    WHERE NOT partner.blocked
      AND (customer.active OR (customer.id IS NULL AND ${permitsCompany} AND company.id IS NOT NULL))
      ${references} ${search}
    ORDER BY ${rank} lower(${names}), partner.id
    OFFSET ${exact ? 0 : (page - 1) * pageSize} LIMIT ${exact ? 1 : pageSize + 1}`;
  return {
    page: exact ? 1 : page,
    hasMore: rows.length > pageSize,
    items: rows.slice(0, pageSize),
  };
}
