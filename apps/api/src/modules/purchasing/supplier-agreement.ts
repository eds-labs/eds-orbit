import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  purchaseOrderAgreement,
  type PurchaseOrderAgreement,
  type SupplierAgreementUpdate,
  type SupplierAgreementView,
} from "../../../../../packages/schemas/src/purchasing-supplier-agreement.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  resolveSupplierAgreement,
  supplierAgreementChoices,
} from "../contracts/contract.ts";

const whereSupplier = (scope: Scope, id: string) => ({
  workspaceId: scope.workspaceId,
  projectId: scope.projectId,
  id,
});
const day = (value: string | null) =>
  value === null ? null : new Date(`${value}T00:00:00.000Z`);
const formatDay = (value: Date | null) =>
  value?.toISOString().slice(0, 10) ?? null;

export const supplierAgreementSelect = {
  partnerId: true,
  version: true,
  agreementRevisionId: true,
  agreementValidFrom: true,
  agreementValidUntil: true,
} as const;

async function supplierForAgreement(tx: DbTx, scope: Scope, id: string) {
  const supplier = await tx.purchasingSupplier.findFirst({
    where: whereSupplier(scope, id),
    select: { ...supplierAgreementSelect, active: true },
  });
  if (!supplier) throw new DomainError("NOT_FOUND", 404);
  return supplier;
}

function sourceUnavailable(error: unknown) {
  return (
    error instanceof DomainError &&
    (error.status === 403 ||
      error.status === 404 ||
      error.code === "MODULE_DEPENDENCY_DISABLED")
  );
}

function applicability(
  on: string,
  from: string | null,
  through: string | null,
): NonNullable<SupplierAgreementView["current"]>["applicability"] {
  if (!from) return "undated";
  if (on < from) return "scheduled";
  if (through && on > through) return "expired";
  return "effective";
}

export async function readSupplierAgreement(
  tx: DbTx,
  scope: Scope,
  id: string,
  q: string,
): Promise<SupplierAgreementView> {
  const {
    partnerId,
    agreementRevisionId,
    agreementValidFrom,
    agreementValidUntil,
    version,
  } = await supplierForAgreement(tx, scope, id);
  const base = { version, linked: agreementRevisionId !== null };
  try {
    const choices = await supplierAgreementChoices(tx, scope, partnerId, q);
    const revision = agreementRevisionId
      ? await resolveSupplierAgreement(
          tx,
          scope,
          partnerId,
          agreementRevisionId,
        ).catch((error: unknown) => {
          if (sourceUnavailable(error)) return null;
          throw error;
        })
      : null;
    const validFrom = formatDay(agreementValidFrom);
    const validUntil = formatDay(agreementValidUntil);
    const current = revision
      ? {
          ...revision,
          validFrom,
          validUntil,
          applicability: applicability(
            new Date().toISOString().slice(0, 10),
            validFrom,
            validUntil,
          ),
        }
      : null;
    return { ...base, ...choices, current, available: true };
  } catch (error) {
    if (!sourceUnavailable(error)) throw error;
    return {
      ...base,
      available: false,
      current: null,
      choices: [],
      hasMore: false,
    };
  }
}

export async function updateSupplierAgreement(
  tx: DbTx,
  scope: Scope,
  id: string,
  { version, revisionId, validFrom, validUntil }: SupplierAgreementUpdate,
): Promise<SupplierAgreementView> {
  const supplier = await supplierForAgreement(tx, scope, id);
  if (supplier.version !== version)
    throw new DomainError("VERSION_CONFLICT", 409);
  const currentFrom = formatDay(supplier.agreementValidFrom);
  const currentUntil = formatDay(supplier.agreementValidUntil);
  const sameRevision = supplier.agreementRevisionId === revisionId;
  const from = !revisionId
    ? null
    : validFrom === undefined && sameRevision
      ? currentFrom
      : (validFrom ?? null);
  const through = !revisionId
    ? null
    : validUntil === undefined && sameRevision
      ? currentUntil
      : (validUntil ?? null);

  if (through && (!from || through < from))
    throw new DomainError("SUPPLIER_AGREEMENT_VALIDITY_INVALID", 422);
  if (revisionId) {
    if (!supplier.active) throw new DomainError("SUPPLIER_ARCHIVED", 409);
    const revision = await resolveSupplierAgreement(
      tx,
      scope,
      supplier.partnerId,
      revisionId,
    );
    if (!revision.active)
      throw new DomainError("SUPPLIER_AGREEMENT_SUPERSEDED", 409);
  }
  if (!sameRevision || currentFrom !== from || currentUntil !== through) {
    const updated = await tx.purchasingSupplier.updateMany({
      where: { ...whereSupplier(scope, id), version },
      data: {
        agreementRevisionId: revisionId,
        agreementValidFrom: day(from),
        agreementValidUntil: day(through),
        version: { increment: 1 },
      },
    });
    if (updated.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
    await audit(tx, scope, "purchasing.supplier.agreement.updated", id, {
      fields: [
        !sameRevision && "agreementRevisionId",
        currentFrom !== from && "agreementValidFrom",
        currentUntil !== through && "agreementValidUntil",
      ].filter(Boolean),
      version: version + 1,
    });
  }
  return readSupplierAgreement(tx, scope, id, "");
}

/** Only an effective, independently readable approval can be offered for issue. */
export async function reviewPurchaseOrderAgreement(
  tx: DbTx,
  scope: Scope,
  supplier: Pick<
    Awaited<ReturnType<typeof supplierForAgreement>>,
    keyof typeof supplierAgreementSelect
  >,
  priceOn: string,
): Promise<PurchaseOrderAgreement | undefined> {
  const validFrom = formatDay(supplier.agreementValidFrom);
  const validUntil = formatDay(supplier.agreementValidUntil);
  if (
    !supplier.agreementRevisionId ||
    !validFrom ||
    applicability(priceOn, validFrom, validUntil) !== "effective"
  )
    return undefined;
  try {
    const revision = await resolveSupplierAgreement(
      tx,
      scope,
      supplier.partnerId,
      supplier.agreementRevisionId,
    );
    if (!revision.active) return undefined;
    return {
      revisionId: revision.revisionId,
      title: revision.title,
      number: revision.number,
      approvedAt: revision.approvedAt,
      supplierVersion: supplier.version,
      validFrom,
      validUntil,
      priceOn,
    };
  } catch (error) {
    if (!sourceUnavailable(error)) throw error;
    return undefined;
  }
}

/** Historical values stay frozen, with access still derived from Contracts. */
export async function readPurchaseOrderAgreement(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  value: unknown,
): Promise<PurchaseOrderAgreement | undefined> {
  const snapshot = purchaseOrderAgreement.parse(value);
  try {
    const { partnerId } = await supplierForAgreement(tx, scope, supplierId);
    await resolveSupplierAgreement(tx, scope, partnerId, snapshot.revisionId);
    return snapshot;
  } catch (error) {
    if (!sourceUnavailable(error)) throw error;
    return undefined;
  }
}
