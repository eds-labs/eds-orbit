import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";

export const MAX_STOCK_QUANTITY = 2_147_483_647;

type Positioned = { stockLocationId: string | null };
type LocationReadScope = Pick<Scope, "workspaceId" | "projectId">;

export async function readStockLocations(
  tx: DbTx,
  { workspaceId, projectId }: LocationReadScope,
  rows: readonly Positioned[],
) {
  const ids = [
    ...new Set(
      rows.flatMap(({ stockLocationId }) =>
        stockLocationId ? [stockLocationId] : [],
      ),
    ),
  ];
  if (!ids.length)
    return new Map<
      string,
      {
        warehouseId: string;
        salesEligible: boolean;
        reservationEligible: boolean;
      }
    >();
  const where = { workspaceId, projectId };
  const bins = await tx.inventoryStockLocation.findMany({
    where: { ...where, id: { in: ids } },
    select: {
      id: true,
      warehouseId: true,
      active: true,
      zone: true,
      salesEnabled: true,
      reservationEnabled: true,
    },
  });
  const activeWarehouses = new Set(
    (
      await tx.inventoryWarehouse.findMany({
        where: {
          ...where,
          id: { in: [...new Set(bins.map(({ warehouseId }) => warehouseId))] },
          active: true,
        },
        select: { id: true },
      })
    ).map(({ id }) => id),
  );
  return new Map(
    bins.map((bin) => {
      const usable =
        bin.active &&
        bin.zone !== "quarantine" &&
        activeWarehouses.has(bin.warehouseId);
      return [
        bin.id,
        {
          warehouseId: bin.warehouseId,
          salesEligible: usable && bin.salesEnabled,
          reservationEligible:
            usable && bin.salesEnabled && bin.reservationEnabled,
        },
      ];
    }),
  );
}

export async function readTrackingAvailability(
  tx: DbTx,
  { workspaceId, projectId }: LocationReadScope,
  rows: readonly { id: string }[],
) {
  if (!rows.length)
    return new Map<string, { available: number; expiredOnHand: number }>();
  const balances = await tx.$queryRaw<
    { id: string; available: number; expiredOnHand: number }[]
  >`
    SELECT stock.id, inventory_trace_available(stock."workspaceId", stock."projectId", stock.id) AS available,
      COALESCE((
        SELECT SUM(t."onHand")::int FROM "InventoryStockTrace" t
        JOIN "InventoryStockLot" lot ON (lot."workspaceId", lot."projectId", lot.id)
          = (t."workspaceId", t."projectId", t."lotId")
        JOIN "Project" project ON (project."workspaceId", project.id) = (t."workspaceId", t."projectId")
        WHERE (t."workspaceId", t."projectId", t."itemId") = (stock."workspaceId", stock."projectId", stock.id)
          AND lot."expiresOn" < (CURRENT_TIMESTAMP AT TIME ZONE project.timezone)::date
      ), 0) AS "expiredOnHand"
    FROM "FinanceStockItem" stock
    JOIN "InventoryArticle" article ON (article."workspaceId", article."projectId", article.id)
      = (stock."workspaceId", stock."projectId", stock."articleId")
    WHERE stock."workspaceId" = ${workspaceId}::uuid AND stock."projectId" = ${projectId}::uuid
      AND stock.id = ANY(${rows.map(({ id }) => id)}::uuid[]) AND article."trackingMode" <> 'none'
  `;
  return new Map(
    balances.map(({ id, available, expiredOnHand }) => [
      id,
      { available, expiredOnHand },
    ]),
  );
}

export function withStockAvailability<
  Row extends Positioned & {
    onHand: number;
    reserved: number;
    blocked: number;
  },
>(
  row: Row,
  locations: Awaited<ReturnType<typeof readStockLocations>>,
  traced?: { available: number },
) {
  const location = row.stockLocationId
    ? locations.get(row.stockLocationId)
    : undefined;
  const salesEligible = location?.salesEligible ?? false;
  const reservationEligible = location?.reservationEligible ?? false;
  const available = reservationEligible
    ? (traced?.available ?? row.onHand - row.reserved - row.blocked)
    : 0;
  return {
    ...row,
    warehouseId: location?.warehouseId ?? null,
    salesEligible,
    reservationEligible,
    available,
    publishable: available,
  };
}

/** Central SQL equivalent used by scoped bulk read models. Aliases are code-owned. */
export function eligibleStockSql(alias: "stock" | "p") {
  const stock = alias === "stock" ? Prisma.sql`stock` : Prisma.sql`p`;
  return Prisma.sql`CASE WHEN EXISTS (
    SELECT 1 FROM "InventoryStockLocation" AS bin
    JOIN "InventoryWarehouse" AS warehouse
      ON (warehouse."workspaceId", warehouse."projectId", warehouse.id)
       = (bin."workspaceId", bin."projectId", bin."warehouseId")
    WHERE (bin."workspaceId", bin."projectId", bin.id)
        = (${stock}."workspaceId", ${stock}."projectId", ${stock}."stockLocationId")
      AND bin.active AND warehouse.active AND bin.zone IS DISTINCT FROM 'quarantine'
      AND bin."salesEnabled" AND bin."reservationEnabled"
  ) THEN COALESCE(inventory_trace_available(${stock}."workspaceId", ${stock}."projectId", ${stock}.id),
    ${stock}."onHand"::bigint - ${stock}.reserved - ${stock}.blocked) ELSE 0 END`;
}
