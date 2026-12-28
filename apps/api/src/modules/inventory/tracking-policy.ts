import { assertNoOpenStockTransit } from "./stock-transit-guard.ts";
import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import { registeredOpenStockPurchaseCommitment } from "../../platform/modules/contributions.ts";
import { projectDay } from "./article-master.ts";
import { canTrackStock } from "./article-policy.ts";

export const trackingMovementPrefix = "inventory-tracking:";
export const packagingMaterialMovementPrefix = trackingMovementPrefix + "packaging:";
export const trackingMode = z.enum(["none", "lot", "serial"]);
export const trackingRotation = z.enum(["fifo", "fefo"]);
export const trackingPolicyView = z.object({
  mode: trackingMode,
  rotation: trackingRotation,
  expiryRequired: z.boolean(),
  version: z.int().positive(),
});
export type TrackingPolicy = z.infer<typeof trackingPolicyView>;

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const policySelect = {
  trackingMode: true,
  trackingRotation: true,
  trackingExpiryRequired: true,
  version: true,
} as const;

export async function readTrackingPolicy(tx: DbTx, scope: Scope, id: string) {
  const article = await tx.inventoryArticle.findFirst({
    where: { ...tenant(scope), id },
    select: policySelect,
  });
  if (!article) throw new DomainError("NOT_FOUND", 404);
  return trackingPolicyView.parse({
    mode: article.trackingMode,
    rotation: article.trackingRotation,
    expiryRequired: article.trackingExpiryRequired,
    version: article.version,
  });
}

export async function changeTrackingPolicy(
  tx: DbTx,
  scope: Scope,
  id: string,
  draft: TrackingPolicy,
) {
  if (
    (draft.mode === "none" &&
      (draft.rotation !== "fifo" || draft.expiryRequired)) ||
    (draft.rotation === "fefo" && !draft.expiryRequired)
  ) {
    throw new DomainError("TRACKING_POLICY_INVALID", 422);
  }
  const current = await readTrackingPolicy(tx, scope, id);
  if (current.version !== draft.version)
    throw new DomainError("STALE_VERSION", 409);
  if (
    current.mode === draft.mode &&
    current.rotation === draft.rotation &&
    current.expiryRequired === draft.expiryRequired
  )
    return current;
  const article = await tx.inventoryArticle.findFirstOrThrow({
    where: { ...tenant(scope), id },
    select: {
      articleType: true,
      lifecycle: true,
      stockMode: true,
      salesEnabled: true,
      purchasingEnabled: true,
    },
  });
  if (draft.mode !== "none" && !canTrackStock(article))
    throw new DomainError("ARTICLE_STOCK_DISABLED", 409);

  await assertNoOpenStockTransit(tx, scope, { articleId: id });
  const occupied = await tx.financeStockItem.findFirst({
    where: {
      ...tenant(scope),
      articleId: id,
      OR: [
        { onHand: { not: 0 } },
        { reserved: { not: 0 } },
        { inspectionOnHand: { not: 0 } },
        { blocked: { not: 0 } },
      ],
    },
    select: { id: true },
  });
  const [claims] = await tx.$queryRaw<{ present: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM "InventoryChannelAllocationLine" line
      JOIN "FinanceStockItem" stock ON (stock."workspaceId", stock."projectId", stock.id)
        = (line."workspaceId", line."projectId", line."itemId")
      WHERE (line."workspaceId", line."projectId", stock."articleId")
        = (${scope.workspaceId}::uuid, ${scope.projectId}::uuid, ${id}::uuid)
        AND line.quantity > line."releasedQuantity") AS present
  `;
  if (occupied || claims?.present) throw new DomainError("TRACKING_RECONCILIATION_REQUIRED", 409);
  if (
    draft.mode !== "none" &&
    current.mode === "none" &&
    (await registeredOpenStockPurchaseCommitment()?.(tx, scope, id))
  )
    throw new DomainError("TRACKING_PURCHASE_COMMITMENT_OPEN", 409);

  if (
    current.mode !== draft.mode &&
    (await tx.inventoryStockTrace.count({
      where: { ...tenant(scope), articleId: id },
    }))
  )
    throw new DomainError("TRACKING_HISTORY_MODE_LOCKED", 409);

  const updated = await tx.inventoryArticle.update({
    where: { id, version: draft.version },
    data: {
      trackingMode: draft.mode,
      trackingRotation: draft.rotation,
      trackingExpiryRequired: draft.expiryRequired,
      version: { increment: 1 },
    },
    select: { version: true },
  });
  await audit(tx, scope, "inventory.tracking.policy.changed", id, {
    mode: draft.mode,
    rotation: draft.rotation,
    expiryRequired: draft.expiryRequired,
  });
  return { ...draft, version: updated.version };
}

export async function trackingSlices(
  tx: DbTx,
  scope: Scope,
  target: { itemId: string; receiptMovementId?: string } | { articleId: string },
  page?: { cursor?: string; take: number },
) {
  const [day, rows] = await Promise.all([
    projectDay(tx, scope),
    tx.inventoryStockTrace.findMany({
      where: {
        ...tenant(scope),
        ...target,
        ...(page?.cursor && { id: { gt: page.cursor } }),
      },
      orderBy: { id: "asc" },
      ...(page && { take: page.take }),
    }),
  ]);
  const lotIds = [
    ...new Set(rows.flatMap(({ lotId }) => (lotId ? [lotId] : []))),
  ];
  const lots = lotIds.length
    ? await tx.inventoryStockLot.findMany({
        where: { ...tenant(scope), id: { in: lotIds } },
        select: { id: true, code: true, expiresOn: true },
      })
    : [];
  const byId = new Map(lots.map((lot) => [lot.id, lot]));
  const stock = rows.length ? await tx.$queryRaw<{ id: string; bound: bigint; blocked: boolean }[]>`
    SELECT t.id, inventory_channel_bound(t."workspaceId", t."projectId", t."itemId", t.id) AS bound,
      inventory_count_blocks_stock(t."workspaceId", t."projectId", t."itemId") AS blocked
    FROM "InventoryStockTrace" t
    WHERE (t."workspaceId", t."projectId") = (${scope.workspaceId}::uuid, ${scope.projectId}::uuid)
      AND t.id IN (${Prisma.join(rows.map(row => Prisma.sql`${row.id}::uuid`))})
  ` : [];
  const claims = new Map(stock.map(row => [row.id, row]));
  return rows.map((row) => {
    const lot = row.lotId ? byId.get(row.lotId) : undefined;
    const expiresOn = lot?.expiresOn?.toISOString().slice(0, 10) ?? null;
    const expired = expiresOn !== null && expiresOn < day;
    const claim = claims.get(row.id);
    return {
      ...row,
      lotCode: lot?.code ?? null,
      expiresOn,
      expired,
      available: expired || claim?.blocked ? 0 : Math.max(0, row.onHand - row.reserved - Number(claim?.bound ?? 0)),
    };
  });
}
export function readTrackingSlices(tx: DbTx, scope: Scope, itemId: string) {
  return trackingSlices(tx, scope, { itemId });
}

export async function allocateTrackedStock(
  tx: DbTx,
  scope: Scope,
  itemId: string,
  policy: Pick<TrackingPolicy, "rotation" | "expiryRequired">,
  quantity: number,
  traceId?: string,
) {
  const eligible = (await readTrackingSlices(tx, scope, itemId))
    .filter(
      (row) =>
        row.available > 0 && (!policy.expiryRequired || row.expiresOn !== null),
    )
    .sort((a, b) => {
      const byExpiry =
        policy.rotation === "fefo"
          ? (a.expiresOn ?? "9999-12-31").localeCompare(
              b.expiresOn ?? "9999-12-31",
            )
          : 0;
      return (
        byExpiry ||
        a.receivedAt.getTime() - b.receivedAt.getTime() ||
        a.id.localeCompare(b.id)
      );
    });
  if (traceId && !eligible.some((row) => row.id === traceId))
    throw new DomainError("TRACKING_SLICE_UNAVAILABLE", 409);
  if (
    traceId &&
    (eligible[0]?.id !== traceId || (eligible[0]?.available ?? 0) < quantity)
  )
    throw new DomainError("TRACKING_ROTATION_REQUIRED", 409);
  let outstanding = quantity;
  const allocation = [];
  for (const row of eligible) {
    if (!outstanding) break;
    const selected = Math.min(row.available, outstanding);
    outstanding -= selected;
    allocation.push({ id: row.id, quantity: selected, expired: row.expired });
  }
  if (outstanding) throw new DomainError("STOCK_UNAVAILABLE", 409);
  return allocation;
}
