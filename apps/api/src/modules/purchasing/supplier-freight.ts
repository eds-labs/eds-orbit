import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { decimalToMicros } from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  SupplierFreightUpdate,
  SupplierFreightView,
} from "../../../../../packages/schemas/src/purchasing-freight.ts";
import { audit, DomainError } from "../../shared.ts";
import { projectSupplierFreight, supplierFreightSelect } from "./freight.ts";
import { knownCurrency } from "./prices.ts";

const supplierScope = ({ workspaceId, projectId }: Scope, id: string) => ({
  workspaceId,
  projectId,
  id,
});

async function supplierFreight(tx: DbTx, scope: Scope, supplierId: string) {
  const supplier = await tx.purchasingSupplier.findFirst({
    where: supplierScope(scope, supplierId),
    select: { ...supplierFreightSelect, active: true, version: true },
  });
  if (!supplier) throw new DomainError("NOT_FOUND", 404);
  return supplier;
}

export async function readSupplierFreight(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
): Promise<SupplierFreightView> {
  const supplier = await supplierFreight(tx, scope, supplierId);
  return {
    version: supplier.version,
    freight: projectSupplierFreight(supplier),
  };
}

export async function updateSupplierFreight(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  { version, freight }: SupplierFreightUpdate,
): Promise<SupplierFreightView> {
  const supplier = await supplierFreight(tx, scope, supplierId);
  if (supplier.version !== version)
    throw new DomainError("VERSION_CONFLICT", 409);
  if (freight && !supplier.active)
    throw new DomainError("SUPPLIER_ARCHIVED", 409);

  if (freight) knownCurrency(freight.currency);
  const fields = {
    freightCurrency: freight?.currency ?? null,
    freightNetMicros: freight ? decimalToMicros(freight.net) : null,
    freeFreightMinimumNetMicros:
      freight?.freeFromNet != null
        ? decimalToMicros(freight.freeFromNet)
        : null,
  };
  if (
    supplier.freightCurrency === fields.freightCurrency &&
    supplier.freightNetMicros === fields.freightNetMicros &&
    supplier.freeFreightMinimumNetMicros === fields.freeFreightMinimumNetMicros
  )
    return { version, freight: projectSupplierFreight(supplier) };

  const changed = await tx.purchasingSupplier.updateMany({
    where: { ...supplierScope(scope, supplierId), version },
    data: { ...fields, version: { increment: 1 } },
  });
  if (changed.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);

  await audit(tx, scope, "purchasing.supplier.freight.updated", supplierId, {
    fields: ["freight"],
    version: version + 1,
  });
  return { version: version + 1, freight: projectSupplierFreight(fields) };
}
