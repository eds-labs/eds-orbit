import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { subtractSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { backlogCandidates } from "./backlog.ts";
import { requireModule } from "./gate.ts";
import { READ } from "./permissions.ts";
import { fulfilmentPositions } from "./set-fulfilment.ts";

const calendarDate = (date: Date) => date.toISOString().slice(0, 10);

/** Planning uses the AP08 commitments and native posted base quantities, scoped to a warehouse. */
export async function readInventoryPlanningSales(
  tx: DbTx,
  scope: Scope,
  { articleId, warehouseId, from, until }: {
    articleId: string; warehouseId: string; from: Date; until: Date;
  },
) {
  try {
    await requireModule(tx, scope);
    const actor = await actorScope(scope.workspaceId, scope.projectId, scope.userId);
    if (!actor) throw new DomainError("NOT_FOUND", 404);
    authorize(moduleScope(actor, "sales"), READ);
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status)) return null;
    throw error;
  }

  const { workspaceId, projectId } = scope;
  const positions = await tx.$queryRaw<{ id: string }[]>`
    SELECT position.id
    FROM "FinanceStockItem" position
    JOIN "InventoryStockLocation" bin
      ON (bin."workspaceId", bin."projectId", bin.id)
        = (position."workspaceId", position."projectId", position."stockLocationId")
    WHERE (position."workspaceId", position."projectId", position."articleId", bin."warehouseId")
      = (${workspaceId}::uuid, ${projectId}::uuid, ${articleId}::uuid, ${warehouseId}::uuid)
  `;
  const positionIds = positions.map(({ id }) => id);
  if (!positionIds.length) return { unreserved: 0, sold: 0, returned: 0 };
  const relevant = new Set(positionIds);
  const backlog = await backlogCandidates(tx, scope, undefined, undefined, positionIds);
  let unreserved = 0;
  try {
    for (const line of backlog) {
      const need = subtractSalesQuantities(line.open, line.reserved);
      // A set can span warehouses. Use its frozen component identities and factors.
      const positions = fulfilmentPositions(line, need);
      for (const { itemId, quantity } of positions) {
        if (relevant.has(itemId)) unreserved += quantity;
      }
    }
  } catch (error) {
    if (error instanceof DomainError && [
      "NONREPRESENTABLE_INTEGER_BASE_QUANTITY", "SET_STOCK_QUANTITY_EXCEEDED",
    ].includes(error.code)) return null;
    throw error;
  }
  const [history] = await tx.$queryRaw<{ sold: bigint; returned: bigint }[]>`
    SELECT
      COALESCE(SUM(-movement.delta::bigint) FILTER (
        WHERE movement.kind = 'delivery' AND movement.delta < 0
          AND EXISTS (
            SELECT 1
            FROM "FinanceDelivery" delivery
            JOIN "FinanceSaleOrder" sale
              ON (sale."workspaceId", sale."projectId", sale.id::text)
                = (movement."workspaceId", movement."projectId", movement.reason)
            WHERE (delivery."workspaceId", delivery."projectId", delivery."requestHash")
                = (movement."workspaceId", movement."projectId", movement."requestHash")
              AND NOT delivery."directFulfillment" AND NOT sale."noChargeReplacement"
              AND delivery."deliveredOn" >= ${calendarDate(from)}::date
              AND delivery."deliveredOn" < ${calendarDate(until)}::date
              AND starts_with(movement."externalKey", 'delivery:' || delivery."externalKey" || ':')
          )
      ), 0)::bigint AS sold,
      COALESCE(SUM(movement."inspectionDelta") FILTER (
        WHERE movement.kind = 'return_inspection_receipt' AND movement."inspectionDelta" > 0
          AND (
            starts_with(movement."externalKey", 'return-inspection:')
            OR EXISTS (
              SELECT 1
              FROM "InventoryStockTraceMovement" trace
              JOIN "FinanceStockMovement" origin
                ON (origin."workspaceId", origin."projectId", origin.id)
                  = (trace."workspaceId", trace."projectId", trace."reversesMovementId")
              WHERE (trace."workspaceId", trace."projectId", trace."movementId")
                = (movement."workspaceId", movement."projectId", movement.id)
                AND origin.kind = 'delivery'
            )
          )
          AND (movement."createdAt" AT TIME ZONE project.timezone)::date >= ${calendarDate(from)}::date
          AND (movement."createdAt" AT TIME ZONE project.timezone)::date < ${calendarDate(until)}::date
      ), 0)::bigint AS returned
    FROM "FinanceStockMovement" movement
    JOIN "Project" project ON (project."workspaceId", project.id) = (movement."workspaceId", movement."projectId")
    WHERE (movement."workspaceId", movement."projectId") = (${workspaceId}::uuid, ${projectId}::uuid)
      AND movement."itemId" = ANY(${positionIds}::uuid[])
      AND movement.kind IN ('delivery', 'return_inspection_receipt')
  `;
  return { unreserved, sold: Number(history!.sold), returned: Number(history!.returned) };
}
