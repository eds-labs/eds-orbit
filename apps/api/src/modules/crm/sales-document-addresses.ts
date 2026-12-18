import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesDocumentAddressChoices,
  salesDocumentAddressKind,
  type SalesDocumentAddressChoices,
} from "../../../../../packages/schemas/src/sales-document-addresses.ts";
import { DomainError } from "../../shared.ts";

const documentAddressAudience = "crm";

const addressFields = {
  id: true,
  kind: true,
  label: true,
  street: true,
  houseNumber: true,
  extra: true,
  postalCode: true,
  city: true,
  region: true,
  countryCode: true,
  isDefault: true,
} as const;

/** Only the document address audience for an already authorized Sales operation. */
export async function salesDocumentAddressProjection(
  tx: DbTx,
  s: Scope,
  companyId: string,
  explicitIds: string[] = [],
): Promise<SalesDocumentAddressChoices> {
  const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
  const company = await tx.crmCompany.findFirst({
    where: { ...tenant, id: companyId },
    select: { counterpartyId: true },
  });
  if (!company) throw new DomainError("NOT_FOUND", 404);
  return salesPartnerDocumentAddressProjection(
    tx,
    s,
    company.counterpartyId,
    explicitIds,
  );
}

/** Same document projection after Sales resolves a native customer profile. */
export async function salesPartnerDocumentAddressProjection(
  tx: DbTx,
  s: Scope,
  partnerId: string,
  explicitIds: string[] = [],
): Promise<SalesDocumentAddressChoices> {
  const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
  const partner = await tx.financeCounterparty.findFirst({
    where: { ...tenant, id: partnerId },
    select: { id: true, name: true, version: true },
  });
  if (!partner) throw new DomainError("NOT_FOUND", 404);

  const items = await tx.businessPartnerAddress.findMany({
    where: {
      ...tenant,
      partnerId: partner.id,
      audience: documentAddressAudience,
      kind: { in: salesDocumentAddressKind.options },
      ...(explicitIds.length
        ? { OR: [{ isDefault: true }, { id: { in: explicitIds } }] }
        : {}),
    },
    select: addressFields,
    orderBy: [{ isDefault: "desc" }, { kind: "asc" }, { id: "asc" }],
    take: 101,
  });
  return salesDocumentAddressChoices.parse({
    version: partner.version,
    name: partner.name,
    items: items.slice(0, 100),
    hasMore: items.length > 100,
  });
}

/** City-only projection for already authorized document selectors. */
export function salesPartnerCityProjection(
  s: Scope,
  partnerId: Prisma.Sql,
  q: string,
) {
  const match = q
    ? Prisma.sql`(strpos(lower(city), lower(${q})) > 0) DESC,`
    : Prisma.empty;
  return Prisma.sql`
    SELECT city FROM "BusinessPartnerAddress"
    WHERE "workspaceId" = ${s.workspaceId}::uuid AND "projectId" = ${s.projectId}::uuid
      AND "partnerId" = ${partnerId} AND audience = ${documentAddressAudience}
      AND kind IN (${Prisma.join(salesDocumentAddressKind.options)})
    ORDER BY ${match} "isDefault" DESC, kind, id LIMIT 1
  `;
}
