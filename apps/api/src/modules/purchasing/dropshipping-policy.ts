import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  SupplierDropshippingUpdate,
  SupplierDropshippingView,
} from "../../../../../packages/schemas/src/purchasing-dropshipping.ts";
import { audit, DomainError } from "../../shared.ts";

type Approval = {
  active: boolean;
  dropshipEnabled: boolean;
  dropshipCountries: readonly string[];
};

/** A source can narrow a supplier's approval. An empty supplier list grants no destinations. */
export function effectiveDropshippingCountries(
  source: Approval,
  supplier: Approval,
) {
  if (
    !source.active ||
    !supplier.active ||
    !source.dropshipEnabled ||
    !supplier.dropshipEnabled
  )
    return [];
  const restricted = new Set(source.dropshipCountries);
  return supplier.dropshipCountries.filter(
    (country) => restricted.size === 0 || restricted.has(country),
  );
}

const whereSupplier = ({ workspaceId, projectId }: Scope, id: string) => ({
  workspaceId,
  projectId,
  id,
});

async function supplierApproval(tx: DbTx, scope: Scope, supplierId: string) {
  const supplier = await tx.purchasingSupplier.findFirst({
    where: whereSupplier(scope, supplierId),
    select: {
      active: true,
      version: true,
      dropshipEnabled: true,
      dropshipCountries: true,
    },
  });
  if (!supplier) throw new DomainError("NOT_FOUND", 404);
  return supplier;
}

export async function readSupplierDropshipping(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
): Promise<SupplierDropshippingView> {
  const supplier = await supplierApproval(tx, scope, supplierId);
  return {
    version: supplier.version,
    enabled: supplier.dropshipEnabled,
    countries: supplier.dropshipCountries,
  };
}

export async function updateSupplierDropshipping(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  input: SupplierDropshippingUpdate,
): Promise<SupplierDropshippingView> {
  const supplier = await supplierApproval(tx, scope, supplierId);
  if (supplier.version !== input.version)
    throw new DomainError("VERSION_CONFLICT", 409);
  if (input.enabled && !supplier.active)
    throw new DomainError("SUPPLIER_ARCHIVED", 409);

  const countries = [...input.countries].sort();
  const unchanged =
    input.enabled === supplier.dropshipEnabled &&
    countries.length === supplier.dropshipCountries.length &&
    countries.every(
      (country, index) => supplier.dropshipCountries[index] === country,
    );
  if (unchanged)
    return { version: input.version, enabled: input.enabled, countries };
  const change = await tx.purchasingSupplier.updateMany({
    where: { ...whereSupplier(scope, supplierId), version: input.version },
    data: {
      dropshipEnabled: input.enabled,
      dropshipCountries: countries,
      version: { increment: 1 },
    },
  });
  if (change.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
  const version = input.version + 1;
  await audit(
    tx,
    scope,
    "purchasing.supplier.dropshipping.updated",
    supplierId,
    {
      version,
      enabled: input.enabled,
      destinationCount: countries.length,
    },
  );
  return { version, enabled: input.enabled, countries };
}
