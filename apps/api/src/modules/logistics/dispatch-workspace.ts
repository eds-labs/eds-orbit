import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { storedParcelPositions } from "../../../../../packages/schemas/src/logistics-parcel-lines.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { READ } from "./permissions.ts";

const MAX_DELIVERIES = 250;
const MAX_SHIPMENTS = 2_000;

type DispatchShipmentStatus =
  | "pending"
  | "label_created"
  | "in_transit"
  | "out_for_delivery"
  | "delivered"
  | "unknown";

export type DispatchTransport = {
  complete: boolean;
  shipments: {
    id: string;
    status: DispatchShipmentStatus;
    lines: { lineId: string; quantity: number }[];
    validLines: boolean;
  }[];
};

export async function assertDispatchTransportRead(tx: DbTx, scope: Scope) {
  const { workspaceId, projectId, userId } = scope;
  const actor = await actorScope(workspaceId, projectId, userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "logistics"), READ);
  await requireModule(tx, scope);
}

function dispatchStatus(
  status: string,
  lastEventAt: Date | null,
): DispatchShipmentStatus {
  if (status === "pending" || status === "label_created") return status;
  if (
    lastEventAt &&
    (status === "in_transit" ||
      status === "out_for_delivery" ||
      status === "delivered")
  )
    return status;
  return "unknown";
}

/** Positions use the native Logistics quantity: base units for stock, whole
 * sets for bundles. Sales matches positions to the order within each delivery. */
export async function readDispatchTransport(
  tx: DbTx,
  scope: Scope,
  deliveryIds: readonly string[],
): Promise<Map<string, DispatchTransport>> {
  await assertDispatchTransportRead(tx, scope);
  const ids = [...new Set(deliveryIds)];
  if (ids.length > MAX_DELIVERIES)
    throw new DomainError("DISPATCH_DELIVERY_LIMIT", 422);
  const result = new Map<string, DispatchTransport>();
  if (!ids.length) return result;

  const rows = await tx.financeShipment.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      deliveryId: { in: ids },
      originShipmentId: null,
      cancellationState: { not: "cancelled" },
    },
    select: {
      id: true,
      deliveryId: true,
      status: true,
      lines: true,
      lastEventAt: true,
      cancellationState: true,
    },
    orderBy: { id: "asc" },
    take: MAX_SHIPMENTS + 1,
  });
  if (rows.length > MAX_SHIPMENTS) {
    // The limit may have omitted shipments for any requested delivery.
    for (const id of ids) result.set(id, { complete: false, shipments: [] });
    return result;
  }

  for (const row of rows) {
    const projection: DispatchTransport = result.get(row.deliveryId) ?? {
      complete: true,
      shipments: [],
    };
    const parsed = storedParcelPositions.safeParse(row.lines);
    const lines = parsed.success ? parsed.data : [];
    const validLines =
      lines.length > 0 &&
      new Set(lines.map(({ lineId }) => lineId)).size === lines.length;
    projection.shipments.push({
      id: row.id,
      status:
        row.cancellationState === "void_pending"
          ? "unknown"
          : dispatchStatus(row.status, row.lastEventAt),
      lines: validLines ? lines : [],
      validLines,
    });
    result.set(row.deliveryId, projection);
  }
  return result;
}
