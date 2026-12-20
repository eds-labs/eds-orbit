import {
  db,
  Prisma,
  scopedRead,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  inventoryAvailabilityReason,
  type InventoryAvailabilityInput,
  type InventoryAvailabilityReason,
  type InventoryAvailabilitySnapshot,
} from "../../../../../packages/schemas/src/inventory-commerce.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { requireModule } from "./gate.ts";
import { READ } from "./permissions.ts";
import { DomainError, hash } from "../../shared.ts";
import { articleOperations } from "./article-policy.ts";
import { eligibleStockSql } from "./stock-balances.ts";
import { effectiveBaseUnit } from "./units.ts";

export function readInventoryCommerce<T>(
  scope: Scope,
  fn: (tx: DbTx) => Promise<T>,
) {
  authorize(scope, READ);
  return scopedRead(
    scope.workspaceId,
    scope.projectId,
    async (tx) => {
      await requireModule(tx, scope);
      return fn(tx);
    },
    db,
    { consistent: true },
  );
}

type Position = InventoryAvailabilitySnapshot["positions"][number];
type AvailabilityPage = {
  availableQuantity: bigint;
  positionCount: bigint;
  positionVersions: string;
  validCursor: boolean;
  positions: Position[];
  asOf: Date;
};

export async function readInventoryAvailability(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  {
    articleId,
    warehouseId,
    channelId,
    cursor,
    limit = 25,
  }: InventoryAvailabilityInput,
): Promise<InventoryAvailabilitySnapshot> {
  const tenant = { workspaceId, projectId };
  const [article, warehouse] = await Promise.all([
    tx.inventoryArticle.findFirst({
      where: { ...tenant, id: articleId },
      select: {
        articleType: true,
        lifecycle: true,
        salesEnabled: true,
        purchasingEnabled: true,
        stockMode: true,
        baseUnitCode: true,
        unit: true,
        version: true,
      },
    }),
    tx.inventoryWarehouse.findFirst({
      where: { ...tenant, id: warehouseId },
      select: { active: true, type: true, version: true },
    }),
  ]);
  if (!article || !warehouse) throw new DomainError("NOT_FOUND", 404);

  const baseUnitCode = effectiveBaseUnit(article);
  const permissions = articleOperations(article);
  const reasons = new Set<InventoryAvailabilityReason>();
  if (permissions.sale)
    reasons.add(inventoryAvailabilityReason.parse(permissions.sale));
  if (permissions.stock)
    reasons.add(inventoryAvailabilityReason.parse(permissions.stock));
  if (warehouse.type !== "standard") reasons.add("WAREHOUSE_UNSUPPORTED");
  if (!warehouse.active) reasons.add("WAREHOUSE_INACTIVE");
  if (!baseUnitCode) reasons.add("BASE_UNIT_REQUIRED");
  const quantitiesAllowed = reasons.size === 0;
  const after = cursor
    ? Prisma.sql`WHERE p.id > ${cursor}::uuid`
    : Prisma.empty;
  const validCursor = cursor
    ? Prisma.sql`EXISTS (SELECT 1 FROM positions WHERE id = ${cursor}::uuid)`
    : Prisma.sql`TRUE`;

  const [snapshot] = await tx.$queryRaw<AvailabilityPage[]>`
    WITH positions AS (
      SELECT stock.id, bin.id AS "stockLocationId", stock.version,
             bin.version AS "locationVersion",
             CASE WHEN ${quantitiesAllowed}
             THEN GREATEST(0, ${eligibleStockSql("stock")})
             ELSE 0 END AS "availableQuantity"
      FROM "FinanceStockItem" stock
      JOIN "InventoryStockLocation" bin
        ON (bin."workspaceId", bin."projectId", bin.id)
         = (stock."workspaceId", stock."projectId", stock."stockLocationId")
      WHERE stock."workspaceId" = ${workspaceId}::uuid
        AND stock."projectId" = ${projectId}::uuid
        AND stock."articleId" = ${articleId}::uuid
        AND bin."warehouseId" = ${warehouseId}::uuid
    ), page AS (
      SELECT p.id AS "positionId", p."stockLocationId", p."availableQuantity"
      FROM positions p ${after}
      ORDER BY p.id
      LIMIT ${limit + 1}
    )
    SELECT COALESCE(SUM("availableQuantity"), 0)::bigint AS "availableQuantity",
           count(*) AS "positionCount",
           COALESCE(string_agg(
             concat_ws(':', id, "stockLocationId", version, "locationVersion", "availableQuantity"),
             ',' ORDER BY id
           ), '') AS "positionVersions",
           ${validCursor} AS "validCursor",
           COALESCE(
             (SELECT jsonb_agg(to_jsonb(page) ORDER BY "positionId") FROM page),
             '[]'::jsonb
           ) AS positions,
           CURRENT_TIMESTAMP AS "asOf"
    FROM positions
  `;
  if (!snapshot?.validCursor) throw new DomainError("NOT_FOUND", 404);
  const availableQuantity = Number(snapshot.availableQuantity);
  if (!Number.isSafeInteger(availableQuantity))
    throw new DomainError("INVENTORY_AVAILABILITY_LIMIT", 409);
  if (snapshot.positionCount === 0n) reasons.add("NO_STOCK_POSITIONS");
  else if (quantitiesAllowed && availableQuantity === 0)
    reasons.add("NO_ELIGIBLE_QUANTITY");
  const positions = snapshot.positions.slice(0, limit);
  const revision = hash({
    projectId,
    articleId,
    warehouseId,
    articleVersion: article.version,
    warehouseVersion: warehouse.version,
    baseUnitCode,
    reasons: [...reasons],
    positions: snapshot.positionVersions,
  });
  return {
    version: 1,
    projectId,
    articleId,
    warehouseId,
    asOf: snapshot.asOf.toISOString(),
    revision,
    baseUnitCode,
    availableQuantity,
    reasons: [...reasons],
    channel: {
      status: "unsupported",
      reason: channelId ? "CHANNEL_POLICY_UNAVAILABLE" : "CHANNEL_REQUIRED",
    },
    positions,
    nextCursor:
      snapshot.positions.length > limit
        ? (positions.at(-1)?.positionId ?? null)
        : null,
  };
}
