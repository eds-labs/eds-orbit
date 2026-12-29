import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { requireModule } from "./gate.ts";
import { READ } from "./permissions.ts";

/** Minimal outbound projection. Joining by delivery alone would expose other
 * orders in the same consolidated delivery. No label, parcel or tracking ID. */
export async function salesShipmentStatus(tx: DbTx, s: Scope) {
  try {
    await requireModule(tx, s);
    const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
    if (!actor) return null;
    authorize(moduleScope(actor, "logistics"), READ);
  } catch (error) {
    if (
      error instanceof DomainError &&
      ([403, 404].includes(error.status) ||
        error.code === "MODULE_DEPENDENCY_DISABLED")
    )
      return null;
    throw error;
  }
  return Prisma.sql`
    SELECT shipment."deliveryId", lower(position->>'lineId') AS "lineId", shipment.status
    FROM "FinanceShipment" shipment
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(shipment.lines)='array' THEN shipment.lines ELSE '[]'::jsonb END
    ) position
    WHERE shipment."workspaceId" = ${s.workspaceId}::uuid AND shipment."projectId" = ${s.projectId}::uuid
      AND shipment."originShipmentId" IS NULL`;
}

/** In-progress or unresolved packaging/booking for an exact native order line. */
export async function activeSalesShipmentPreparation(tx: DbTx, s: Scope, lineId: string) {
  const [row] = await tx.$queryRaw<{ active: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "FinanceShipment" shipment
      WHERE shipment."workspaceId" = ${s.workspaceId}::uuid AND shipment."projectId" = ${s.projectId}::uuid
        AND shipment."originShipmentId" IS NULL AND shipment."cancellationState" <> 'cancelled'
        AND shipment."handedOverAt" IS NULL AND shipment.status NOT IN ('delivered', 'in_transit', 'out_for_delivery')
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(shipment.lines) = 'array'
               THEN shipment.lines ELSE '[]'::jsonb END) position
          WHERE lower(position->>'lineId') = ${lineId}
        )
        AND (shipment."leaseToken" IS NOT NULL OR shipment."bookingState" IN ('booking', 'uncertain')
          OR shipment."cancellationState" = 'void_pending'
          OR EXISTS (
            SELECT 1 FROM "LogisticsShipmentPackaging" packaging
            WHERE (packaging."workspaceId", packaging."projectId", packaging."shipmentId") =
              (shipment."workspaceId", shipment."projectId", shipment.id) AND packaging."returnedAt" IS NULL
          ))
    ) AS active
  `;
  return row?.active ?? true;
}
