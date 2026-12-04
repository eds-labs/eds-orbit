import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  supplierContactKind,
  supplierDocumentOptions,
  supplierDocumentSnapshotSchema,
  supplierOrderingAddressKind,
  supplierReturnAddressOptions,
  supplierReturnAddressSnapshot,
  type SupplierDocumentSelection,
  type SupplierReturnAddressSelection,
} from "../../../../../packages/schemas/src/purchasing-supplier-document.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { READ } from "./permissions.ts";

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

const contactFields = {
  id: true,
  kind: true,
  name: true,
  firstName: true,
  lastName: true,
  department: true,
  jobTitle: true,
  email: true,
  phone: true,
  mobile: true,
  preferred: true,
  preferredChannel: true,
} as const;

export async function requireSupplierDocumentAccess(tx: DbTx, scope: Scope) {
  const identity = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!identity) throw new DomainError("NOT_FOUND", 404);
  const crm = moduleScope(identity, "crm");
  authorize(crm, READ);
  await requireModule(tx, crm);
}

export async function canReadSupplierDocumentSnapshot(tx: DbTx, scope: Scope) {
  try {
    await requireSupplierDocumentAccess(tx, scope);
    return true;
  } catch (error) {
    if (
      error instanceof DomainError &&
      (error.status === 403 || error.status === 404)
    )
      return false;
    throw error;
  }
}

function queryScope(scope: Scope, partnerId: string) {
  const base = {
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
    partnerId,
    audience: "crm",
  };
  return {
    partner: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      id: partnerId,
    },
    address: { ...base, kind: { in: supplierOrderingAddressKind.options } },
    contact: { ...base, kind: { in: supplierContactKind.options } },
  };
}

async function currentPartnerVersion(
  tx: DbTx,
  where: ReturnType<typeof queryScope>["partner"],
  allowBlocked = false,
) {
  const partner = await tx.financeCounterparty.findFirst({
    where: { ...where, ...(!allowBlocked && { blockedAt: null }) },
    select: { version: true },
  });
  if (!partner) throw new DomainError("NOT_FOUND", 404);
  return partner.version;
}

const limit = 25;

export async function supplierDocumentDetails(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  q: string,
) {
  await requireSupplierDocumentAccess(tx, scope);
  const where = queryScope(scope, partnerId);
  const partnerVersion = await currentPartnerVersion(tx, where.partner);
  const contains = { contains: q, mode: "insensitive" } as const;
  const [addresses, contacts] = await Promise.all([
    tx.businessPartnerAddress.findMany({
      where: {
        ...where.address,
        ...(q && {
          OR: [{ label: contains }, { street: contains }, { city: contains }],
        }),
      },
      select: addressFields,
      orderBy: [{ isDefault: "desc" }, { kind: "asc" }, { id: "asc" }],
      take: limit + 1,
    }),
    tx.businessPartnerContact.findMany({
      where: {
        ...where.contact,
        ...(q && {
          OR: [
            { name: contains },
            { firstName: contains },
            { lastName: contains },
            { department: contains },
          ],
        }),
      },
      select: contactFields,
      orderBy: [{ preferred: "desc" }, { kind: "asc" }, { id: "asc" }],
      take: limit + 1,
    }),
  ]);
  if ((await currentPartnerVersion(tx, where.partner)) !== partnerVersion)
    throw new DomainError("SUPPLIER_DOCUMENT_CHANGED", 409);
  return supplierDocumentOptions.parse({
    partnerVersion,
    addresses: addresses.slice(0, limit),
    contacts: contacts.slice(0, limit),
    hasMore: addresses.length > limit || contacts.length > limit,
  });
}

export async function supplierDocumentSnapshot(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  { expectedPartnerVersion, addressId, contactId }: SupplierDocumentSelection,
) {
  await requireSupplierDocumentAccess(tx, scope);
  const where = queryScope(scope, partnerId);
  const partnerVersion = await currentPartnerVersion(tx, where.partner);
  if (partnerVersion !== expectedPartnerVersion)
    throw new DomainError("SUPPLIER_DOCUMENT_CHANGED", 409);
  const [address, contact] = await Promise.all([
    addressId
      ? tx.businessPartnerAddress.findFirst({
          where: { ...where.address, id: addressId },
          select: addressFields,
        })
      : null,
    contactId
      ? tx.businessPartnerContact.findFirst({
          where: { ...where.contact, id: contactId },
          select: contactFields,
        })
      : null,
  ]);
  if ((await currentPartnerVersion(tx, where.partner)) !== partnerVersion)
    throw new DomainError("SUPPLIER_DOCUMENT_CHANGED", 409);
  if ((addressId && !address) || (contactId && !contact))
    throw new DomainError("NOT_FOUND", 404);
  return supplierDocumentSnapshotSchema.parse({
    partnerVersion,
    ...(address && { address }),
    ...(contact && { contact }),
  });
}

export async function supplierReturnAddressChoices(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  q: string,
) {
  await requireSupplierDocumentAccess(tx, scope);
  const where = queryScope(scope, partnerId);
  const partnerVersion = await currentPartnerVersion(tx, where.partner, true);
  const contains = { contains: q, mode: "insensitive" } as const;
  const addresses = await tx.businessPartnerAddress.findMany({
    where: {
      ...where.address,
      kind: "returns",
      ...(q && {
        OR: [{ label: contains }, { street: contains }, { city: contains }],
      }),
    },
    select: addressFields,
    orderBy: [{ isDefault: "desc" }, { id: "asc" }],
    take: limit + 1,
  });
  if ((await currentPartnerVersion(tx, where.partner, true)) !== partnerVersion)
    throw new DomainError("SUPPLIER_DOCUMENT_CHANGED", 409);
  return supplierReturnAddressOptions.parse({
    partnerVersion,
    addresses: addresses.slice(0, limit),
    hasMore: addresses.length > limit,
  });
}

export async function resolveSupplierReturnAddress(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  { expectedPartnerVersion, addressId }: SupplierReturnAddressSelection,
) {
  await requireSupplierDocumentAccess(tx, scope);
  const where = queryScope(scope, partnerId);
  const partnerVersion = await currentPartnerVersion(tx, where.partner, true);
  if (partnerVersion !== expectedPartnerVersion)
    throw new DomainError("SUPPLIER_DOCUMENT_CHANGED", 409);
  const selected = await tx.businessPartnerAddress.findFirst({
    where: { ...where.address, id: addressId, kind: "returns" },
    select: addressFields,
  });
  if ((await currentPartnerVersion(tx, where.partner, true)) !== partnerVersion)
    throw new DomainError("SUPPLIER_DOCUMENT_CHANGED", 409);
  if (!selected) throw new DomainError("NOT_FOUND", 404);
  const { isDefault: _isDefault, ...address } = selected;
  return supplierReturnAddressSnapshot.parse({ partnerVersion, address });
}
