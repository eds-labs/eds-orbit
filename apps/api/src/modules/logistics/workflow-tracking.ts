import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { PeriodicTask } from "../../platform/jobs/types.ts";
import { availableCarriers } from "./carrier.ts";
import { syncTracking } from "./service.ts";
import {
  requireShipmentWorkflow,
  shipmentWorkflowEnabled,
} from "./workflow-access.ts";

const refreshMs = 5 * 60_000;
const pageSize = 10;

/** Test fixtures are the only registered adapters available to this workflow. */
function trackingCarrier() {
  if (!shipmentWorkflowEnabled() || loadConfig().EXECUTION_MODE !== "test")
    return null;
  return availableCarriers()[0]?.id ?? null;
}

async function candidates(
  tx: DbTx,
  scope: Scope,
  carrier: string,
  limit: number,
) {
  return tx.$queryRaw<{ id: string; workflowTrackingCheckedAt: Date | null }[]>`
    SELECT shipment.id, shipment."workflowTrackingCheckedAt"
    FROM "FinanceShipment" AS shipment
    JOIN "LogisticsShipmentMethod" AS method
      ON method."workspaceId" = shipment."workspaceId"
      AND method."projectId" = shipment."projectId"
      AND method."shipmentId" = shipment.id
    WHERE shipment."workspaceId" = ${scope.workspaceId}::uuid
      AND shipment."projectId" = ${scope.projectId}::uuid
      AND shipment."originShipmentId" IS NULL
      AND shipment."cancellationState" = 'active'
      AND shipment."bookingState" = 'booked'
      AND shipment."bookingId" IS NOT NULL
      AND shipment.status IN ('label_created', 'in_transit', 'out_for_delivery')
      AND shipment.carrier = ${carrier}
      AND method.snapshot->>'environment' = 'test'
      AND lower(method.snapshot->>'carrierCode') = shipment.carrier
      AND method.snapshot->'capabilities'->'tracking' = to_jsonb(true)
    ORDER BY shipment."workflowTrackingCheckedAt" NULLS FIRST, shipment.id
    LIMIT ${limit}
  `;
}

export async function runShipmentWorkflowTracking(
  scope: Scope,
  now = new Date(),
) {
  const carrier = trackingCarrier();
  if (!carrier) return;
  const { checked, moreDue } = await scoped(
    scope.workspaceId,
    scope.projectId,
    async (tx) => {
      await requireShipmentWorkflow(tx, scope);
      const due = (await candidates(tx, scope, carrier, pageSize + 1)).filter(
        ({ workflowTrackingCheckedAt }) =>
          !workflowTrackingCheckedAt ||
          workflowTrackingCheckedAt.getTime() <= now.getTime() - refreshMs,
      );
      const checked = due.slice(0, pageSize).map(({ id }) => id);
      if (checked.length) {
        await tx.financeShipment.updateMany({
          where: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            id: { in: checked },
          },
          data: { workflowTrackingCheckedAt: now },
        });
      }
      return { checked, moreDue: due.length > pageSize };
    },
  );
  // The committed check timestamp coordinates workers. Provider I/O is outside the lock.
  for (const id of checked) {
    try {
      await syncTracking(scope, id);
    } catch {
      // Retry this parcel on a later pass while continuing with the rest of the page.
    }
  }
  if (!checked.length) return;
  return { wakeAt: new Date(now.getTime() + (moreDue ? 1_000 : refreshMs)) };
}

export const shipmentWorkflowTrackingTask: PeriodicTask = {
  name: "logistics-shipment-tracking",
  async nextDueAt(tx, scope) {
    const carrier = trackingCarrier();
    if (!carrier) return null;
    await requireShipmentWorkflow(tx, scope);
    const [parcel] = await candidates(tx, scope, carrier, 1);
    if (!parcel) return null;
    return parcel.workflowTrackingCheckedAt
      ? new Date(parcel.workflowTrackingCheckedAt.getTime() + refreshMs)
      : new Date();
  },
  run: runShipmentWorkflowTracking,
};
