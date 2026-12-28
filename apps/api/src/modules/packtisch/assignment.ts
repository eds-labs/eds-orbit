import { packTenant } from "../../platform/packtisch/assignments.ts";
import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { SalesPickListPreview } from "../../../../../packages/schemas/src/sales-pick-list.ts";
import { resolveShippingMethodForShipment } from "../logistics/contract.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import { DomainError } from "../../platform/shared.ts";

export async function publishPackTask(
  tx: DbTx,
  s: Scope,
  order: {
    id: string;
    version: number;
    methodId?: string;
    promisedDeliveryOn?: string;
  },
  pickId: string,
  plan: SalesPickListPreview,
) {
  if (
    loadConfig().ORBIT_PACKTISCH !== "true" ||
    !order.methodId ||
    !(await moduleActive(tx, s, "packtisch"))
  )
    return;
  const tenant = packTenant(s);
  const warehouses = [
    ...new Set(plan.groups.map((group) => group.warehouseId)),
  ];
  const route = await tx.packPilotRoute.findFirst({
    where: {
      ...tenant,
      methodId: order.methodId,
      warehouseId: { in: warehouses },
      enabled: true,
    },
    orderBy: { id: "asc" },
  });
  if (!route) return;
  const method = await tx.logisticsShippingMethod.findFirst({
    where: { ...tenant, id: order.methodId, active: true },
    select: { version: true },
  });
  if (!method) return;
  let validManualMethod = false;
  try {
    const snapshot = await resolveShippingMethodForShipment(
      tx,
      s,
      order.methodId,
      method.version,
    );
    validManualMethod =
      snapshot.environment === "manual" && snapshot.labelFormat === "pdf";
  } catch (error) {
    if (
      !(error instanceof DomainError) ||
      ![403, 404, 409, 422].includes(error.status)
    )
      throw error;
  }
  const deliveryCount = await tx.financeDelivery.count({
    where: { ...tenant, orderId: order.id },
  });
  await tx.packTask.create({
    data: {
      ...tenant,
      id: randomUUID(),
      orderId: order.id,
      pickId,
      warehouseId: route.warehouseId,
      routeId: route.id,
      routeRevision: route.revision,
      methodId: order.methodId,
      methodRevision: method.version,
      priorityDay: order.promisedDeliveryOn,
      status: warehouses.length === 1 && validManualMethod ? "ready" : "review",
      snapshot: { plan, orderVersion: order.version, deliveryCount },
    },
  });
}
