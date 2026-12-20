import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { stockOperationError, stockTenant } from "./stock-transit-guard.ts";
import { canTrackStock } from "./article-policy.ts";
import { requireLocation } from "./stock-location-preferences.ts";
import { readTrackingPolicy } from "./tracking-policy.ts";

export async function countPosition(tx: DbTx, scope: Scope, itemId: string, warehouseId: string) {
  const tenant = stockTenant(scope);
  const position = await tx.financeStockItem.findFirst({ where: { ...tenant, id: itemId } });
  if (!position?.stockLocationId) stockOperationError("NOT_FOUND", 404);
  const bin = await requireLocation(tx, scope, position.stockLocationId);
  if (bin.warehouseId !== warehouseId) stockOperationError("NOT_FOUND", 404);
  const [warehouse, article] = await Promise.all([
    tx.inventoryWarehouse.findFirst({ where: { ...tenant, id: warehouseId }, select: { type: true } }),
    tx.inventoryArticle.findFirst({
      where: { ...tenant, id: position.articleId }, select: { articleType: true, stockMode: true },
    }),
  ]);
  if (warehouse?.type !== "standard" || !article || !canTrackStock(article))
    stockOperationError("STOCK_OPERATION_LOCATION_UNSUPPORTED");
  return position;
}

export async function countLineSnapshots(
  tx: DbTx, scope: Scope, session: { id: string; itemIds: string[]; warehouseId: string; round: number },
) {
  const snapshots = [];
  for (const itemId of session.itemIds) {
    const item = await countPosition(tx, scope, itemId, session.warehouseId);
    const policy = await readTrackingPolicy(tx, scope, item.articleId);
    const tenant = stockTenant(scope);
    const traces = policy.mode === "none" ? [] : await tx.inventoryStockTrace.findMany({
      where: { ...tenant, itemId, OR: [{ onHand: { gt: 0 } }, { inspectionOnHand: { gt: 0 } }] },
      orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
      take: 251,
    });
    if (snapshots.length + Math.max(1, traces.length) > 250)
      stockOperationError("COUNT_TOO_MANY_LINES", 422);
    const lots = traces.some(({ lotId }) => lotId) ? await tx.inventoryStockLot.findMany({
      where: { ...tenant, articleId: item.articleId, id: { in: traces.flatMap(({ lotId }) => lotId ? [lotId] : []) } },
      select: { id: true, code: true },
    }) : [];
    const lotById = new Map(lots.map(({ id, code }) => [id, code]));
    const lines = traces.length ? traces : [null];
    for (const trace of lines) {
      snapshots.push({
        ...ids(scope), sessionId: session.id, round: session.round,
        itemId, articleId: item.articleId, location: item.location, positionVersion: item.version,
        traceId: trace?.id ?? null,
        lotCode: trace?.lotId ? lotById.get(trace.lotId) ?? null : null,
        serial: trace?.serial ?? null, expectedOnHand: trace?.onHand ?? item.onHand,
        expectedInspectionOnHand: trace?.inspectionOnHand ?? item.inspectionOnHand,
      });
    }
  }
  return snapshots;
}
