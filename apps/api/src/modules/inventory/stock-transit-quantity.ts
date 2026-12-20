import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";

export async function stockTransitQuantity(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  articleId: string,
) {
  const [total] = await tx.$queryRaw<{ quantity: bigint }[]>`
    SELECT COALESCE(SUM(dispatched - received - returned), 0) AS quantity
    FROM "InventoryStockTransfer"
    WHERE "workspaceId" = ${workspaceId}::uuid
      AND "projectId" = ${projectId}::uuid
      AND status IN ('dispatched', 'partially_received')
      AND "articleId" = ${articleId}::uuid
  `;
  return Number(total!.quantity);
}
