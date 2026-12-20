import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { requireInventoryAccess } from "./service.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({ workspaceId, projectId });

export async function assertPurchasingPlanningWarehouse(
  tx: DbTx, scope: Scope, warehouseId: string,
) {
  await requireInventoryAccess(tx, scope);
  const warehouse = await tx.inventoryWarehouse.findFirst({
    where: { ...tenant(scope), id: warehouseId, active: true, type: "standard" },
    select: { id: true },
  });
  if (!warehouse) throw new DomainError("PURCHASING_PLANNING_WAREHOUSE_UNAVAILABLE", 404);
}

/** Validates the actual physical destination of a purchase with an assigned warehouse. */
export async function assertPurchasingPlanningReceiptPosition(
  tx: DbTx, scope: Scope, warehouseId: string, positionId: string,
) {
  const match = await tx.$queryRaw<{ id: string }[]>`
    SELECT position.id
    FROM "FinanceStockItem" position
    JOIN "InventoryStockLocation" bin
      ON (bin."workspaceId", bin."projectId", bin.id)
        = (position."workspaceId", position."projectId", position."stockLocationId")
    WHERE (position."workspaceId", position."projectId", position.id, bin."warehouseId")
      = (${scope.workspaceId}::uuid, ${scope.projectId}::uuid, ${positionId}::uuid, ${warehouseId}::uuid)
  `;
  if (!match.length) throw new DomainError("PURCHASING_RECEIPT_WAREHOUSE_MISMATCH", 409);
}
