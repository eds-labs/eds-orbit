import { reservationAutomationPurpose } from "../../platform/tenancy/reservation-automation.ts";
import { requireModule } from "./gate.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { canTrackStock } from "./article-policy.ts";
import { requireInventoryAccess } from "./service.ts";
import { readStockLocations } from "./stock-balances.ts";
import { readTrackingPolicy } from "./tracking-policy.ts";
import { readTrackedSalesPick } from "./tracking-sales.ts";
import { effectiveBaseUnit } from "./units.ts";

type PickRequest = { itemId: string; ownerLineId: string; quantity: number };
const unavailable = () => new DomainError("PICK_STOCK_UNAVAILABLE", 409);

export async function assertSalesPickStockAccess(tx: DbTx, scope: Scope) {
  if (reservationAutomationPurpose(tx, scope)) await requireModule(tx, scope);
  else await requireInventoryAccess(tx, scope);
}

/** Sales supplies only base quantities for exact positions already committed to its lines. */
export async function readSalesPickStock(
  tx: DbTx,
  scope: Scope,
  requests: readonly PickRequest[],
) {
  await assertSalesPickStockAccess(tx, scope);
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const stock = await tx.financeStockItem.findMany({
    where: { ...tenant, id: { in: requests.map(({ itemId }) => itemId) } },
  });
  const [eligibility, articles, bins] = await Promise.all([
    readStockLocations(tx, scope, stock),
    tx.inventoryArticle.findMany({
      where: { ...tenant, id: { in: stock.map(({ articleId }) => articleId) } },
      select: {
        id: true,
        name: true,
        articleType: true,
        stockMode: true,
        unit: true,
        baseUnitCode: true,
      },
    }),
    tx.inventoryStockLocation.findMany({
      where: {
        ...tenant,
        id: {
          in: stock.flatMap(({ stockLocationId }) => stockLocationId ?? []),
        },
      },
      select: { id: true, code: true, warehouseId: true, version: true },
    }),
  ]);
  const warehouses = await tx.inventoryWarehouse.findMany({
    where: {
      ...tenant,
      id: { in: bins.map(({ warehouseId }) => warehouseId) },
    },
    select: { id: true, code: true, name: true, version: true },
  });

  const byId = new Map(stock.map((row) => [row.id, row]));
  const articlesById = new Map(articles.map((row) => [row.id, row]));
  const binsById = new Map(bins.map((row) => [row.id, row]));
  const warehousesById = new Map(warehouses.map((row) => [row.id, row]));
  const requestedByStock = new Map<string, number>();
  for (const { itemId, quantity } of requests) {
    requestedByStock.set(
      itemId,
      (requestedByStock.get(itemId) ?? 0) + quantity,
    );
  }
  for (const [itemId, quantity] of requestedByStock) {
    const row = byId.get(itemId);
    if (!row || row.reserved < quantity || row.onHand - row.blocked < quantity)
      throw unavailable();
  }

  return Promise.all(
    requests.map(async ({ itemId, ownerLineId, quantity }) => {
      const row = byId.get(itemId)!;
      const bin = row.stockLocationId
        ? binsById.get(row.stockLocationId)
        : undefined;
      const warehouse = bin && warehousesById.get(bin.warehouseId);
      const article = articlesById.get(row.articleId);
      if (
        !bin ||
        !warehouse ||
        !eligibility.get(bin.id)?.salesEligible ||
        !article ||
        !canTrackStock(article)
      )
        throw unavailable();

      const policy = await readTrackingPolicy(tx, scope, article.id);
      const slices =
        policy.mode === "none"
          ? [
              {
                traceId: null,
                lotNumber: null,
                serialNumber: null,
                expiryDate: null,
                quantity,
              },
            ]
          : (
              await readTrackedSalesPick(
                tx,
                scope,
                { itemId, ownerLineId },
                policy,
                quantity,
              )
            ).map(({ id, lotCode, serial, expiresOn, quantity }) => ({
              traceId: id,
              lotNumber: lotCode,
              serialNumber: serial,
              expiryDate: expiresOn,
              quantity,
            }));
      return {
        itemId,
        ownerLineId,
        bin,
        warehouse,
        articleId: article.id,
        sku: row.sku,
        itemTitle: article.name,
        unitCode: effectiveBaseUnit(article) ?? row.unit,
        stockVersion: row.version,
        policyVersion: policy.version,
        slices,
      };
    }),
  );
}

/** Count effective owner-journal changes, even when a release and reserve net to zero. */
export async function salesPickStockProgress(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  positionIds: readonly string[],
) {
  await assertSalesPickStockAccess(tx, scope);
  return tx.financeStockMovement.count({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      itemId: { in: [...new Set(positionIds)] },
      reason: orderId,
      kind: { in: ["reservation", "cancellation", "delivery"] },
      reservedDelta: { not: 0 },
    },
  });
}
