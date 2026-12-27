import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  erpWorkflowsEnabled,
  publishErpWorkflowEvent,
} from "../../platform/events/erp-workflow-events.ts";

export async function publishParcelWorkflowEvent(
  tx: DbTx,
  s: Scope,
  kind: "package_packed" | "shipment_confirmed",
  parcel: { id: string; deliveryId: string; originShipmentId: string | null },
) {
  if (!erpWorkflowsEnabled() || parcel.originShipmentId) return;
  const delivery = await tx.financeDelivery.findFirst({
    where: {
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      id: parcel.deliveryId,
    },
    select: { orderId: true },
  });
  if (!delivery) return;
  await publishErpWorkflowEvent(tx, s, kind, "logistics.shipment", parcel.id, {
    deliveryId: parcel.deliveryId,
    orderId: delivery.orderId,
    parcelId: parcel.id,
  });
}
