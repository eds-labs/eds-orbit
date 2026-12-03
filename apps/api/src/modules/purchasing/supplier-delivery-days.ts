import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  isoWeekdays,
  type IsoWeekday,
  type SupplierDeliveryDaysUpdate,
  type SupplierDeliveryDaysView,
  type SupplierDeliveryWeekdays,
} from "../../../../../packages/schemas/src/purchasing-delivery-days.ts";
import { audit, DomainError } from "../../shared.ts";

const supplierScope = ({ workspaceId, projectId }: Scope, id: string) => ({
  workspaceId,
  projectId,
  id,
});

const weekdayBit = (weekday: IsoWeekday) => 1 << (weekday - 1);

export function projectDeliveryWeekdays(
  mask: number | null,
): SupplierDeliveryWeekdays | null {
  return mask === null
    ? null
    : isoWeekdays.filter((weekday) => (mask & weekdayBit(weekday)) !== 0);
}

async function supplierDeliveryDays(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
) {
  const supplier = await tx.purchasingSupplier.findFirst({
    where: supplierScope(scope, supplierId),
    select: { deliveryWeekdayMask: true, active: true, version: true },
  });
  if (!supplier) throw new DomainError("NOT_FOUND", 404);
  return supplier;
}

export async function readSupplierDeliveryDays(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
): Promise<SupplierDeliveryDaysView> {
  const supplier = await supplierDeliveryDays(tx, scope, supplierId);
  return {
    version: supplier.version,
    deliveryWeekdays: projectDeliveryWeekdays(supplier.deliveryWeekdayMask),
  };
}

export async function updateSupplierDeliveryDays(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  { version, deliveryWeekdays }: SupplierDeliveryDaysUpdate,
): Promise<SupplierDeliveryDaysView> {
  const supplier = await supplierDeliveryDays(tx, scope, supplierId);
  if (supplier.version !== version)
    throw new DomainError("VERSION_CONFLICT", 409);
  if (deliveryWeekdays && !supplier.active)
    throw new DomainError("SUPPLIER_ARCHIVED", 409);

  const deliveryWeekdayMask =
    deliveryWeekdays?.reduce(
      (mask, weekday) => mask | weekdayBit(weekday),
      0,
    ) ?? null;
  if (deliveryWeekdayMask === supplier.deliveryWeekdayMask)
    return {
      version,
      deliveryWeekdays: projectDeliveryWeekdays(deliveryWeekdayMask),
    };

  const changed = await tx.purchasingSupplier.updateMany({
    where: { ...supplierScope(scope, supplierId), version },
    data: { deliveryWeekdayMask, version: { increment: 1 } },
  });
  if (changed.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);

  const nextVersion = version + 1;
  await audit(
    tx,
    scope,
    "purchasing.supplier.delivery_days.updated",
    supplierId,
    { fields: ["deliveryWeekdays"], version: nextVersion },
  );
  return {
    version: nextVersion,
    deliveryWeekdays: projectDeliveryWeekdays(deliveryWeekdayMask),
  };
}
