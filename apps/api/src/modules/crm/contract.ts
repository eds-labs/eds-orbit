import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { requireModule } from "./gate.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { READ, WRITE } from "./permissions.ts";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { partnerIdentityKind } from "../../../../../packages/schemas/src/partner-profile-picker.ts";
import { DomainError } from "../../shared.ts";
import {
  createCounterparty,
  normalizeCounterpartyName,
} from "./counterparties.ts";
export * from "./client-records.ts";
export * from "./counterparties.ts";
export { READ as CRM_READ } from "./permissions.ts";
export { releasedDocumentReference } from "./document-revision.ts";
export {
  salesDocumentAddressProjection,
  salesPartnerCityProjection,
  salesPartnerDocumentAddressProjection,
} from "./sales-document-addresses.ts";
export {
  findOfferCompanyForPartner,
  offerCompanyForPartner,
  offerCompanyLinkProjection,
} from "./offer-company.ts";
export {
  commercialPartnerIdentityProjection,
  requireCommercialPartner,
} from "./partner-commitments.ts";
/** Narrow shared master-data reference capability. Caller must authorize its owning business operation. */
export async function companyReference(tx: DbTx, s: Scope, id: string) {
  const row = await tx.crmCompany.findFirst({
    where: { id, projectId: s.projectId },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}
/** Resolve only the company ID for an authorized owning-module partner operation. */
export async function companyIdentityForPartner(
  tx: DbTx,
  s: Scope,
  partnerId: string,
) {
  const row = await tx.crmCompany.findFirst({
    where: {
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      counterpartyId: partnerId,
    },
    select: { id: true },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}
export async function contactReference(tx: DbTx, s: Scope, id: string) {
  const row = await tx.crmContact.findFirst({
    where: { id, projectId: s.projectId },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}
export async function portalContacts(tx: DbTx, s: Scope) {
  return tx.crmContact.findMany({
    where: { projectId: s.projectId },
    take: 500,
  });
}

export async function bindContractDocument(
  tx: DbTx,
  s: Scope,
  input: {
    documentId: string;
    documentNumber: number;
    companyId: string;
    readerIds: string[];
  },
) {
  await requireModule(tx, s);
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "crm"), WRITE);
  const document = await tx.clientDocument.findFirst({
    where: {
      projectId: s.projectId,
      id: input.documentId,
      companyId: input.companyId,
      createdBy: s.userId,
    },
  });
  const version =
    document &&
    (await tx.clientDocumentVersion.findFirst({
      where: {
        projectId: s.projectId,
        documentId: document.id,
        number: input.documentNumber,
        released: true,
      },
    }));
  if (!document || !version)
    throw new DomainError("RELEASED_DOCUMENT_REQUIRED", 409);
  if (
    document.readerIds.length &&
    [...document.readerIds].sort().join("\0") !==
      [...new Set(input.readerIds)].sort().join("\0")
  )
    throw new DomainError("DOCUMENT_AUDIENCE_CONFLICT", 409);
  await tx.clientDocument.update({
    where: { id: document.id },
    data: { readerIds: input.readerIds },
  });
  return { document, version };
}
/** Minimal partner directory for already-authorized business-module forms. */
export async function companyDirectory(tx: DbTx, s: Scope) {
  return tx.crmCompany.findMany({
    where: { projectId: s.projectId },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}
/** Attachment choices are editable CRM source operations, not read-only references. */
export async function documentBindingReferences(tx: DbTx, s: Scope) {
  await requireModule(tx, s);
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "crm"), WRITE);
  return documentReferences(tx, s);
}
/** Reference metadata only; bytes and unreleased drafts stay behind CRM access. */
export async function documentReferences(tx: DbTx, s: Scope) {
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "crm"), READ);
  const docs = await tx.clientDocument.findMany({
    where: {
      projectId: s.projectId,
      createdBy: s.userId,
      OR: [{ readerIds: { isEmpty: true } }, { readerIds: { has: s.userId } }],
    },
    select: { id: true, title: true },
  });
  const versions = await tx.clientDocumentVersion.findMany({
    where: {
      projectId: s.projectId,
      documentId: { in: docs.map((d) => d.id) },
      released: true,
    },
    select: { documentId: true, number: true, released: true },
  });
  return docs.map((d) => ({
    ...d,
    versions: versions.filter((v) => v.documentId === d.id),
  }));
}

export type PartnerReferenceFilter = {
  ids?: readonly string[];
  normalizedName?: string;
  emailDomain?: string;
  taxIdPresent?: boolean;
  defaultCategoryId?: string;
  allocationCostCenterId?: string;
};
function partnerFilter(s: Scope, f: PartnerReferenceFilter) {
  return {
    projectId: s.projectId,
    ...(f.ids ? { id: { in: [...f.ids] } } : {}),
    ...(f.normalizedName ? { normalizedName: f.normalizedName } : {}),
    ...(f.emailDomain ? { emailDomains: { has: f.emailDomain } } : {}),
    ...(f.taxIdPresent ? { taxId: { not: null } } : {}),
    ...(f.defaultCategoryId ? { defaultCategoryId: f.defaultCategoryId } : {}),
    ...(f.allocationCostCenterId
      ? {
          defaultAllocation: {
            array_contains: [{ costCenterId: f.allocationCostCenterId }],
          },
        }
      : {}),
  };
}
/** Shared partner identity/accounting-reference projection. No mutable delegate crosses the boundary. */
export async function partnerReferences(
  tx: DbTx,
  s: Scope,
  filter: PartnerReferenceFilter = {},
) {
  return tx.financeCounterparty.findMany({
    where: partnerFilter(s, filter),
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      name: true,
      normalizedName: true,
      taxId: true,
      emailDomains: true,
      defaultCategoryId: true,
      defaultAllocation: true,
    },
  });
}
export async function partnerReference(
  tx: DbTx,
  s: Scope,
  filter: PartnerReferenceFilter,
) {
  return tx.financeCounterparty.findFirst({
    where: partnerFilter(s, filter),
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      name: true,
      normalizedName: true,
      taxId: true,
      emailDomains: true,
      defaultCategoryId: true,
      defaultAllocation: true,
    },
  });
}
export async function partnerReferenceCount(
  tx: DbTx,
  s: Scope,
  filter: PartnerReferenceFilter,
) {
  return tx.financeCounterparty.count({ where: partnerFilter(s, filter) });
}

const partnerDirectoryFields = { id: true, name: true } as const;

/** Only shared legal identity. A business module authorizes its own feature before using this capability. */
export async function searchPartnerIdentities(
  tx: DbTx,
  s: Scope,
  query: string,
) {
  const normalized = normalizeCounterpartyName(query);
  return tx.financeCounterparty.findMany({
    where: {
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      ...(query
        ? {
            OR: [
              { name: { contains: query, mode: "insensitive" } },
              ...(normalized
                ? [{ normalizedName: { contains: normalized } }]
                : []),
            ],
          }
        : {}),
    },
    select: partnerDirectoryFields,
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 100,
  });
}

export async function requirePartnerIdentity(tx: DbTx, s: Scope, id: string) {
  const identity = await tx.financeCounterparty.findFirst({
    where: { workspaceId: s.workspaceId, projectId: s.projectId, id },
    select: partnerDirectoryFields,
  });
  if (!identity) throw new DomainError("PARTNER_NOT_FOUND", 404);
  return identity;
}

function partnerNameMatch(
  name: string,
  normalizedName: string,
): Prisma.FinanceCounterpartyWhereInput {
  return {
    OR: [
      { name: { equals: name, mode: "insensitive" } },
      ...(normalizedName ? [{ normalizedName }] : []),
    ],
  };
}

/** Identity-only choices; the caller attaches only its own authorized profile. */
export async function partnerIdentityChoices(
  tx: DbTx,
  s: Scope,
  { q, partnerId }: { q: string; partnerId?: string },
) {
  const normalized = normalizeCounterpartyName(q);
  const sameName = partnerNameMatch(q, normalized);
  const scope = { workspaceId: s.workspaceId, projectId: s.projectId };
  const find = (filter: Prisma.FinanceCounterpartyWhereInput, take: number) =>
    tx.financeCounterparty.findMany({
      where: { ...scope, ...filter },
      select: {
        ...partnerDirectoryFields,
        kind: true,
        blockedAt: true,
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take,
    });
  const exact = q && !partnerId ? await find(sameName, 100) : [];
  const remaining =
    exact.length === 100 || (!q && !partnerId)
      ? []
      : await find(
          partnerId
            ? { id: partnerId }
            : {
                NOT: sameName,
                OR: [
                  { name: { contains: q, mode: "insensitive" } },
                  ...(normalized
                    ? [{ normalizedName: { contains: normalized } }]
                    : []),
                ],
              },
          100 - exact.length,
        );
  const exactIds = new Set(exact.map(({ id }) => id));
  return [...exact, ...remaining].map((row) => ({
    id: row.id,
    name: row.name,
    kind: partnerIdentityKind.safeParse(row.kind).data ?? null,
    blocked: row.blockedAt !== null,
    exactMatch: exactIds.has(row.id),
  }));
}

/** Require CRM write authority for an authenticated request from another module. */
export async function requireCrmWrite(tx: DbTx, scope: Scope) {
  const crm = moduleScope(scope, "crm");
  authorize(crm, WRITE);
  await requireModule(tx, crm);
}

/** Require current CRM rights when another module exposes a partner history. */
export async function requirePartnerHistoryAccess(
  tx: DbTx,
  s: Scope,
  id: string,
  write = false,
) {
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  const crm = moduleScope(actor, "crm");
  authorize(crm, write ? WRITE : READ);
  await requireModule(tx, crm);
  return requirePartnerIdentity(tx, crm, id);
}

/** Project transactions serialize checks and creation with existing CRM/Finance writers. */
export async function createPartnerIdentity(
  tx: DbTx,
  s: Scope,
  name: string,
  confirmDistinct: boolean,
  kind?: "business" | "person",
  taxId?: string,
) {
  const normalized = normalizeCounterpartyName(name);
  if (!normalized) throw new DomainError("PARTNER_NAME_INVALID", 422);
  if (
    !confirmDistinct &&
    (await tx.financeCounterparty.findFirst({
      where: {
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        ...partnerNameMatch(name.trim(), normalized),
      },
      select: { id: true },
    }))
  )
    throw new DomainError("PARTNER_NAME_CONFLICT", 409);
  const identity = await createCounterparty(tx, s, { name, ...(taxId ? { taxId } : {}) }, kind);
  return { id: identity.id, name: identity.name };
}

/** A bounded identity-only projection to join in paged module directories. */
export function partnerIdentityProjection(s: Scope) {
  return Prisma.sql`SELECT id, name, ("blockedAt" IS NOT NULL) AS blocked FROM "FinanceCounterparty"
    WHERE "workspaceId" = ${s.workspaceId}::uuid AND "projectId" = ${s.projectId}::uuid`;
}

export {
  supplierReturnAddressChoices,
  resolveSupplierReturnAddress,
  supplierDocumentDetails,
  supplierDocumentSnapshot,
  canReadSupplierDocumentSnapshot,
  requireSupplierDocumentAccess,
} from "./supplier-document-details.ts";

export { changePartnerMaster } from "./partner-master.ts";
export { READ as ERP_MASTER_READ, WRITE as ERP_MASTER_WRITE } from "./permissions.ts";

export { suggestDocumentEmailForPartner } from "./document-email-contact.ts";
