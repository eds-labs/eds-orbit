import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { requirePurchaseOrderActor } from "./orders.ts";
import { PRICE_READ } from "./permissions.ts";

/** Open owner commitments in base units. Address text is never a warehouse binding. */
export async function readInventoryPlanningInbound(
  tx: DbTx,
  scope: Scope,
  { articleId, warehouseId }: { articleId: string; warehouseId: string },
) {
  try {
    await requirePurchaseOrderActor(tx, scope, PRICE_READ);
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status)) return null;
    throw error;
  }
  const { workspaceId, projectId } = scope;
  const [total] = await tx.$queryRaw<{
    normal: bigint;
    replacement: bigint;
    undated: bigint;
    unassigned: bigint;
  }[]>`
    WITH inbound AS (
      SELECT issued."planningWarehouseId" AS "warehouseId", issued."promisedDeliveryOn" AS "dueOn",
        line."orderedBaseQuantity" - received.quantity AS quantity, false AS replacement
      FROM "PurchasingOrderLine" line
      JOIN "PurchasingOrder" issued
        ON (issued."workspaceId", issued."projectId", issued.id)
          = (line."workspaceId", line."projectId", line."orderId")
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(receipt."stockQuantity"), 0) AS quantity
        FROM "PurchasingReceiptLine" receipt
        WHERE (receipt."workspaceId", receipt."projectId", receipt."orderId", receipt."orderLineId")
          = (line."workspaceId", line."projectId", line."orderId", line.id)
      ) received
      WHERE (line."workspaceId", line."projectId", line."articleId")
          = (${workspaceId}::uuid, ${projectId}::uuid, ${articleId}::uuid)
        AND received.quantity < line."orderedBaseQuantity"
        AND NOT EXISTS (
          SELECT 1 FROM "PurchasingOrderCancellation" cancellation
          WHERE (cancellation."workspaceId", cancellation."projectId", cancellation."orderId")
            = (line."workspaceId", line."projectId", line."orderId")
        )
      UNION ALL
      SELECT bin."warehouseId", NULL::date,
        replacement."stockQuantity" - received.quantity, true
      FROM "PurchasingOrderLine" line
      JOIN "PurchasingReceiptLine" original
        ON (original."workspaceId", original."projectId", original."orderId", original."orderLineId")
          = (line."workspaceId", line."projectId", line."orderId", line.id)
      JOIN "PurchasingSupplierReturnLine" returned
        ON (returned."workspaceId", returned."projectId", returned."orderId", returned."sourceReceiptLineId")
          = (original."workspaceId", original."projectId", original."orderId", original.id)
      JOIN "PurchasingReplacement" replacement
        ON (replacement."workspaceId", replacement."projectId", replacement."orderId", replacement."returnLineId")
          = (returned."workspaceId", returned."projectId", returned."orderId", returned.id)
      LEFT JOIN "FinanceStockItem" position
        ON (position."workspaceId", position."projectId", position.id)
          = (original."workspaceId", original."projectId", original."stockPositionId")
      LEFT JOIN "InventoryStockLocation" bin
        ON (bin."workspaceId", bin."projectId", bin.id)
          = (position."workspaceId", position."projectId", position."stockLocationId")
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(receipt."stockQuantity"), 0) AS quantity
        FROM "PurchasingReplacementReceipt" receipt
        WHERE (receipt."workspaceId", receipt."projectId", receipt."orderId", receipt."replacementId")
          = (replacement."workspaceId", replacement."projectId", replacement."orderId", replacement.id)
      ) received
      WHERE (line."workspaceId", line."projectId", line."articleId")
          = (${workspaceId}::uuid, ${projectId}::uuid, ${articleId}::uuid)
        AND received.quantity < replacement."stockQuantity"
    )
    SELECT
      COALESCE(SUM(quantity) FILTER (WHERE "warehouseId" = ${warehouseId}::uuid AND NOT replacement), 0)::bigint AS normal,
      COALESCE(SUM(quantity) FILTER (WHERE "warehouseId" = ${warehouseId}::uuid AND replacement), 0)::bigint AS replacement,
      COALESCE(SUM(quantity) FILTER (WHERE "warehouseId" = ${warehouseId}::uuid AND "dueOn" IS NULL), 0)::bigint AS undated,
      COALESCE(SUM(quantity) FILTER (WHERE "warehouseId" IS NULL), 0)::bigint AS unassigned
    FROM inbound
  `;
  return {
    normal: Number(total!.normal),
    replacement: Number(total!.replacement),
    undated: Number(total!.undated),
    unassigned: Number(total!.unassigned),
  };
}

/** A draft is a retained Purchasing intent until the case is issued. */
export async function isInventoryPlanningDraftPending(
  tx: DbTx,
  scope: Scope,
  draftId: string,
) {
  try {
    await requirePurchaseOrderActor(tx, scope, PRICE_READ);
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status)) return null;
    throw error;
  }
  const where = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const draft = await tx.purchasingOrderDraft.findFirst({
    where: { ...where, id: draftId },
    select: { id: true },
  });
  if (!draft) return null;
  return !(await tx.purchasingOrder.findFirst({
    where: { ...where, draftId },
    select: { id: true },
  }));
}
