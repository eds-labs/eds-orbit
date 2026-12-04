import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  SupplierAgreementUpdate,
  SupplierAgreementView,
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

async function supplierForAgreement(tx: DbTx, scope: Scope, id: string) {
  const supplier = await tx.purchasingSupplier.findFirst({
    where: whereSupplier(scope, id),
    select: {
      partnerId: true,
      version: true,
      active: true,
      agreementRevisionId: true,
    },
  });
  if (!supplier) throw new DomainError("NOT_FOUND", 404);
  return supplier;
}

function sourceUnavailable(error: unknown) {
  return (
    error instanceof DomainError &&
    (error.status === 403 || error.status === 404)
  );
}

export async function readSupplierAgreement(
  tx: DbTx,
  scope: Scope,
  id: string,
  q: string,
): Promise<SupplierAgreementView> {
  const { partnerId, agreementRevisionId, version } =
    await supplierForAgreement(tx, scope, id);
  const base = { version, linked: agreementRevisionId !== null };
  try {
    const choices = await supplierAgreementChoices(tx, scope, partnerId, q);
    const current = agreementRevisionId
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
  { version, revisionId }: SupplierAgreementUpdate,
): Promise<SupplierAgreementView> {
  const supplier = await supplierForAgreement(tx, scope, id);
  if (supplier.version !== version)
    throw new DomainError("VERSION_CONFLICT", 409);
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
  if (supplier.agreementRevisionId !== revisionId) {
    const updated = await tx.purchasingSupplier.updateMany({
      where: { ...whereSupplier(scope, id), version },
      data: { agreementRevisionId: revisionId, version: { increment: 1 } },
    });
    if (updated.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
    await audit(tx, scope, "purchasing.supplier.agreement.updated", id, {
      fields: ["agreementRevisionId"],
      version: version + 1,
    });
  }
  return readSupplierAgreement(tx, scope, id, "");
}
