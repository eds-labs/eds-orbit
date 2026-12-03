import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { decimalToMicros } from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  SupplierOrderMinimumUpdate,
  SupplierOrderMinimumView,
} from "../../../../../packages/schemas/src/purchasing-order-minimum.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  projectSupplierOrderMinimum,
  supplierOrderMinimumSelect,
} from "./order-minimum.ts";
import { knownCurrency } from "./prices.ts";

const supplierScope = ({ workspaceId, projectId }: Scope, id: string) => ({
  workspaceId,
  projectId,
  id,
});

async function supplierMinimum(tx: DbTx, scope: Scope, supplierId: string) {
  const supplier = await tx.purchasingSupplier.findFirst({
    where: supplierScope(scope, supplierId),
    select: { ...supplierOrderMinimumSelect, active: true, version: true },
  });
  if (!supplier) throw new DomainError("NOT_FOUND", 404);
  return supplier;
}

export async function readSupplierOrderMinimum(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
): Promise<SupplierOrderMinimumView> {
  const supplier = await supplierMinimum(tx, scope, supplierId);
  return {
    version: supplier.version,
    minimumOrder: projectSupplierOrderMinimum(supplier),
  };
}

export async function updateSupplierOrderMinimum(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  { version, minimumOrder }: SupplierOrderMinimumUpdate,
): Promise<SupplierOrderMinimumView> {
  const supplier = await supplierMinimum(tx, scope, supplierId);
  if (supplier.version !== version)
    throw new DomainError("VERSION_CONFLICT", 409);
  if (minimumOrder && !supplier.active)
    throw new DomainError("SUPPLIER_ARCHIVED", 409);

  if (minimumOrder) knownCurrency(minimumOrder.currency);
  const fields = {
    orderMinimumCurrency: minimumOrder?.currency ?? null,
    minimumOrderNetMicros: minimumOrder
      ? decimalToMicros(minimumOrder.minimumNet)
      : null,
    smallOrderSurchargeNetMicros:
      minimumOrder?.surchargeNet != null
        ? decimalToMicros(minimumOrder.surchargeNet)
        : null,
  };
  if (
    supplier.orderMinimumCurrency === fields.orderMinimumCurrency &&
    supplier.minimumOrderNetMicros === fields.minimumOrderNetMicros &&
    supplier.smallOrderSurchargeNetMicros ===
      fields.smallOrderSurchargeNetMicros
  )
    return { version, minimumOrder: projectSupplierOrderMinimum(supplier) };

  const changed = await tx.purchasingSupplier.updateMany({
    where: { ...supplierScope(scope, supplierId), version },
    data: { ...fields, version: { increment: 1 } },
  });
  if (changed.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);

  await audit(
    tx,
    scope,
    "purchasing.supplier.order_minimum.updated",
    supplierId,
    {
      fields: ["orderMinimum"],
      version: version + 1,
    },
  );
  return {
    version: version + 1,
    minimumOrder: projectSupplierOrderMinimum(fields),
  };
}
