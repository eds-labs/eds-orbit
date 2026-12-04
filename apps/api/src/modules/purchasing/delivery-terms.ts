import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  DeliveryTerm,
  DeliveryTermSnapshot,
  deliveryTermCreate,
  deliveryTermQuery,
  deliveryTermRevision,
  deliveryTermUpdate,
  supplierDeliveryTermUpdate,
  SupplierDeliveryTermView,
} from "../../../../../packages/schemas/src/purchasing-delivery-terms.ts";
import { audit, DomainError } from "../../shared.ts";

const scoped = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const termSelect = {
  id: true,
  code: true,
  name: true,
  terms: true,
  version: true,
  active: true,
} as const;

export async function listDeliveryTerms(
  tx: DbTx,
  scope: Scope,
  { page, state, q }: z.output<typeof deliveryTermQuery>,
) {
  const size = 25;
  const rows = await tx.purchasingDeliveryTerm.findMany({
    where: {
      ...scoped(scope),
      ...(state === "active" && { active: true }),
      ...(q && {
        OR: [
          { code: { contains: q, mode: "insensitive" } },
          { name: { contains: q, mode: "insensitive" } },
        ],
      }),
    },
    select: termSelect,
    orderBy: [{ code: "asc" }, { id: "asc" }],
    skip: (page - 1) * size,
    take: size + 1,
  });
  return { items: rows.slice(0, size), page, hasMore: rows.length > size };
}

export async function createDeliveryTerm(
  tx: DbTx,
  scope: Scope,
  input: z.output<typeof deliveryTermCreate>,
): Promise<DeliveryTerm> {
  const [created] = await tx.purchasingDeliveryTerm.createManyAndReturn({
    data: { id: randomUUID(), ...scoped(scope), ...input },
    skipDuplicates: true,
    select: termSelect,
  });
  if (!created) throw new DomainError("DELIVERY_TERM_CODE_TAKEN", 409);
  await audit(tx, scope, "purchasing.delivery_term.created", created.id, {});
  return created;
}

export async function updateDeliveryTerm(
  tx: DbTx,
  scope: Scope,
  id: string,
  { version, ...data }: z.output<typeof deliveryTermUpdate>,
): Promise<DeliveryTerm> {
  const where = { ...scoped(scope), id };
  const existing = await tx.purchasingDeliveryTerm.findFirst({
    where,
    select: termSelect,
  });
  if (!existing) throw new DomainError("NOT_FOUND", 404);
  if (existing.version !== version)
    throw new DomainError("VERSION_CONFLICT", 409);
  if (
    existing.name === data.name &&
    existing.terms === data.terms &&
    existing.active === data.active
  )
    return existing;
  const result = await tx.purchasingDeliveryTerm.updateMany({
    where: { ...where, version },
    data: { ...data, version: { increment: 1 } },
  });
  if (result.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
  await audit(tx, scope, "purchasing.delivery_term.updated", id, {
    version: version + 1,
    active: data.active,
  });
  return { ...existing, ...data, version: version + 1 };
}

async function supplier(tx: DbTx, scope: Scope, id: string) {
  const row = await tx.purchasingSupplier.findFirst({
    where: { ...scoped(scope), id },
    select: { defaultDeliveryTermId: true, version: true, active: true },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

export async function getSupplierDeliveryTerm(
  tx: DbTx,
  scope: Scope,
  id: string,
): Promise<SupplierDeliveryTermView> {
  const row = await supplier(tx, scope, id);
  const defaultTerm = row.defaultDeliveryTermId
    ? await tx.purchasingDeliveryTerm.findFirst({
        where: { ...scoped(scope), id: row.defaultDeliveryTermId },
        select: termSelect,
      })
    : null;
  return { supplierVersion: row.version, defaultTerm };
}

export async function updateSupplierDeliveryTerm(
  tx: DbTx,
  scope: Scope,
  id: string,
  { supplierVersion, termId }: z.output<typeof supplierDeliveryTermUpdate>,
) {
  const row = await supplier(tx, scope, id);
  if (row.version !== supplierVersion)
    throw new DomainError("VERSION_CONFLICT", 409);
  if (row.defaultDeliveryTermId === termId)
    return getSupplierDeliveryTerm(tx, scope, id);
  if (termId) {
    if (!row.active) throw new DomainError("SUPPLIER_ARCHIVED", 409);
    await resolveDraftDeliveryTerm(tx, scope, termId);
  }
  const result = await tx.purchasingSupplier.updateMany({
    where: { ...scoped(scope), id, version: supplierVersion },
    data: { defaultDeliveryTermId: termId, version: { increment: 1 } },
  });
  if (result.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
  await audit(tx, scope, "purchasing.supplier.delivery_term.updated", id, {
    termId,
  });
  return getSupplierDeliveryTerm(tx, scope, id);
}

export async function resolveDraftDeliveryTerm(
  tx: DbTx,
  scope: Scope,
  id: string | null,
  expected?: z.output<typeof deliveryTermRevision> | null,
): Promise<DeliveryTermSnapshot | null> {
  if (expected !== undefined && (expected?.id ?? null) !== id)
    throw new DomainError("PURCHASE_DELIVERY_TERM_CHANGED", 409);
  if (!id) return null;
  const row = await tx.purchasingDeliveryTerm.findFirst({
    where: { ...scoped(scope), id },
    select: termSelect,
  });
  if (!row?.active)
    throw new DomainError("PURCHASE_DELIVERY_TERM_UNAVAILABLE", 409);
  if (expected && expected.version !== row.version)
    throw new DomainError("PURCHASE_DELIVERY_TERM_CHANGED", 409);
  const { active: _active, ...snapshot } = row;
  return snapshot;
}
