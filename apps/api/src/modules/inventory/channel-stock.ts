import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { CommerceStockPolicy } from "../../../../../packages/schemas/src/commerce-stock.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { articleOperations } from "./article-policy.ts";
import { activeBundleVersion, resolveSetComposition } from "./bundles.ts";
import { requireInventoryAccess } from "./service.ts";
import { eligibleStockSql, MAX_STOCK_QUANTITY } from "./stock-balances.ts";
import { allocateTrackedStock, readTrackingPolicy } from "./tracking-policy.ts";
import { convertArticleQuantity, effectiveBaseUnit } from "./units.ts";

export const channelStockEnabled = () =>
  loadConfig().ORBIT_COMMERCE_CHANNEL_STOCK === "true";

export const channelAllocationInput = z.strictObject({
  listingId: z.uuid(),
  warehouseId: z.uuid(),
  requestRef: z.string().trim().min(1).max(160),
  unitCode: z.string().trim().min(1).max(40),
  quantity: z.int().positive().max(MAX_STOCK_QUANTITY),
  expectedStockRevision: z.string().regex(/^[a-f0-9]{64}$/),
  budget: z.strictObject({ validFrom: z.iso.datetime({ offset: true }), validUntil: z.iso.datetime({ offset: true }) }).optional(),
});
type AllocationInput = z.infer<typeof channelAllocationInput>;
type Target = Pick<AllocationInput, "warehouseId" | "listingId">;
type EffectiveStockPolicy = CommerceStockPolicy & { revision: string };
const tenant = ({ workspaceId, projectId }: Scope) => ({ workspaceId, projectId });

async function channelStock(tx: DbTx, scope: Scope, channelId: string, target: Target, policy: EffectiveStockPolicy) {
  const where = tenant(scope);
  const [listing, warehouse] = await Promise.all([
    tx.commerceListing.findFirst({
      where: { ...where, id: target.listingId, channelId, status: "active", desiredState: "published",
        channel: { status: "active", account: { status: "active", installation: { status: "active" } } } },
    }),
    tx.inventoryWarehouse.findFirst({ where: { ...where, id: target.warehouseId, active: true, type: "standard" } }),
  ]);
  if (!listing || !warehouse || (policy.warehouseIds && !policy.warehouseIds.includes(warehouse.id)))
    throw new DomainError("NOT_FOUND", 404);
  const article = await tx.inventoryArticle.findFirst({ where: { ...where, id: listing.articleId } });
  if (!article) throw new DomainError("NOT_FOUND", 404);
  const blocked = articleOperations(article).sale;
  if (blocked) throw new DomainError(blocked, 409);
  const unitCode = effectiveBaseUnit(article);
  if (!unitCode) throw new DomainError("BASE_UNIT_REQUIRED", 409);
  const composition = article.articleType === "bundle"
    ? await resolveSetComposition(tx, scope, article.id)
    : null;
  if (!composition && articleOperations(article).stock) throw new DomainError("ARTICLE_STOCK_DISABLED", 409);
  const components = composition?.components ?? [{ articleId: article.id, quantityPerSet: 1 }];
  let positions = await tx.$queryRaw<{ id: string; articleId: string; version: number; available: number }[]>`
    SELECT stock.id, stock."articleId", stock.version, (${eligibleStockSql("stock")})::integer AS available
    FROM "FinanceStockItem" stock
    JOIN "InventoryStockLocation" bin ON (bin."workspaceId", bin."projectId", bin.id)
      = (stock."workspaceId", stock."projectId", stock."stockLocationId")
    WHERE (stock."workspaceId", stock."projectId") = (${scope.workspaceId}::uuid, ${scope.projectId}::uuid)
      AND bin."warehouseId" = ${warehouse.id}::uuid
      ${policy.stockLocationIds ? Prisma.sql`AND bin.id = ANY(${policy.stockLocationIds}::uuid[])` : Prisma.empty}
      AND stock."articleId" IN (${Prisma.join(components.map(c => Prisma.sql`${c.articleId}::uuid`))})
    ORDER BY stock."articleId", stock.id
  `;
  const orderPolicy = loadConfig().ORBIT_COMMERCE_ORDER_IMPORT === "true"
    ? await tx.commerceOrderPolicy.findFirst({ where: { ...where, channelId }, select: { policy: true } }) : null;
  const singlePosition = z.object({ enabled: z.literal(true), inventoryAuthority: z.literal("channel_claim") })
    .safeParse(orderPolicy?.policy).success;
  if (singlePosition) {
    const pinned = await tx.$queryRaw<{ articleId: string; itemId: string }[]>`
      SELECT DISTINCT stock."articleId", line."itemId"
      FROM "InventoryChannelAllocation" allocation
      JOIN "InventoryChannelAllocationLine" line
        ON (line."workspaceId", line."projectId", line."allocationId") = (allocation."workspaceId", allocation."projectId", allocation.id)
      JOIN "FinanceStockItem" stock
        ON (stock."workspaceId", stock."projectId", stock.id) = (line."workspaceId", line."projectId", line."itemId")
      WHERE (allocation."workspaceId", allocation."projectId", allocation."channelId", allocation."listingId") =
        (${scope.workspaceId}::uuid, ${scope.projectId}::uuid, ${channelId}::uuid, ${listing.id}::uuid)
        AND line.quantity > line."releasedQuantity" + line."transferredQuantity"
    `;
    positions = components.flatMap(component => {
      const current = pinned.filter(row => row.articleId === component.articleId);
      if (current.length > 1) return [];
      const matching = positions
        .filter(row => row.articleId === component.articleId && (!current.length || row.id === current[0]!.itemId))
        .sort((a, b) => b.available - a.available || a.id.localeCompare(b.id));
      return matching.slice(0, 1);
    });
  }
  const componentAvailability = components.map(component => Math.floor(
    positions.filter(position => position.articleId === component.articleId)
      .reduce((sum, position) => sum + position.available, 0) / component.quantityPerSet,
  ));
  const stockRevision = hash({
    listingId: listing.id, listingRevision: listing.revision, warehouseId: warehouse.id,
    warehouseVersion: warehouse.version, articleId: article.id, articleVersion: article.version,
    bundleVersionId: composition?.versionId, policy: policy.revision, singlePosition, unitCode, positions,
  });
  const allocation = policy.cap == null ? null : await tx.inventoryChannelAllocation.aggregate({
    where: { ...where, channelId, articleId: article.id }, _sum: { quantity: true, releasedQuantity: true, transferredQuantity: true },
  });
  const allocated = (allocation?._sum.quantity ?? 0) - (allocation?._sum.releasedQuantity ?? 0) - (allocation?._sum.transferredQuantity ?? 0);
  const needsReconciliation = await tx.inventoryChannelAllocation.findFirst({
    where: { ...where, channelId, listingId: listing.id, pendingReconciliation: true },
    select: { id: true, revision: true },
  });
  const available = Math.max(0, Math.min(MAX_STOCK_QUANTITY, ...componentAvailability) - (policy.safetyStock ?? 0));
  const buffer = Math.ceil(available * (policy.bufferBasisPoints ?? 0) / 10_000) + (policy.bufferUnits ?? 0);
  return { article, components, composition, positions, unitCode,
    stockRevision: hash([stockRevision, allocated, needsReconciliation]),
    availableQuantity: needsReconciliation ? 0 : Math.max(0, Math.min(available - buffer, (policy.cap ?? MAX_STOCK_QUANTITY) - allocated)) };
}

export async function previewChannelAllocation(tx: DbTx, scope: Scope, channelId: string, target: Target, policy: EffectiveStockPolicy) {
  await requireInventoryAccess(tx, scope);
  if (!channelStockEnabled()) throw new DomainError("NOT_FOUND", 404);
  const { unitCode, stockRevision, availableQuantity } = await channelStock(tx, scope, channelId, target, policy);
  return { unitCode, stockRevision, availableQuantity };
}

/** The caller owns channel authorization and must use the Inventory project write transaction. */
export async function allocateChannelStock(tx: DbTx, scope: Scope, channelId: string, raw: AllocationInput, policy: EffectiveStockPolicy, evaluatedRevision?: string) {
  await requireInventoryAccess(tx, scope, true);
  if (!channelStockEnabled()) throw new DomainError("NOT_FOUND", 404);
  const input = channelAllocationInput.parse(raw);
  if (input.budget) {
    const start = Date.parse(input.budget.validFrom), end = Date.parse(input.budget.validUntil);
    if (loadConfig().EXECUTION_MODE !== "test" || loadConfig().ORBIT_COMMERCE_STOCK_SIMULATOR !== "true" ||
      end <= start || end - start > 24 * 60 * 60_000 || end <= Date.now())
      throw new DomainError("COMMERCE_STOCK_BUDGET_UNAVAILABLE", 409);
  }
  const where = { ...tenant(scope), channelId, requestRef: input.requestRef };
  const requestHash = hash(input);
  const previous = await tx.inventoryChannelAllocation.findFirst({ where });
  const receipt = ({ id, quantity, unitCode }: { id: string; quantity: number; unitCode: string }) => ({
    id, quantity, unitCode, revision: 1,
  });
  if (previous) {
    if (previous.requestHash !== requestHash) throw new DomainError("RETRY_CONFLICT", 409);
    return { receipt: receipt(previous), replayed: true };
  }
  const stock = await channelStock(tx, scope, channelId, input, policy);
  if (stock.stockRevision !== (evaluatedRevision ?? input.expectedStockRevision)) throw new DomainError("STALE_VERSION", 409);
  const converted = stock.unitCode === input.unitCode
    ? { numerator: String(input.quantity), denominator: "1" }
    : await convertArticleQuantity(tx, scope, stock.article, {
      from: input.unitCode, to: stock.unitCode, quantity: String(input.quantity),
    });
  if (converted.denominator !== "1") throw new DomainError("INVENTORY_UNIT_INCOMPATIBLE", 422);
  const quantity = Number(converted.numerator);
  if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity > stock.availableQuantity)
    throw new DomainError("STOCK_UNAVAILABLE", 409);

  const allocation = await tx.inventoryChannelAllocation.create({ data: {
    ...ids(scope), ...where, requestHash, warehouseId: input.warehouseId, listingId: input.listingId,
    articleId: stock.article.id, unitCode: stock.unitCode, quantity, bundleVersionId: stock.composition?.versionId,
    ...(input.budget && { validFrom: new Date(input.budget.validFrom), validUntil: new Date(input.budget.validUntil) }),
  } });
  for (const component of stock.components) {
    const policy = await readTrackingPolicy(tx, scope, component.articleId);
    let outstanding = quantity * component.quantityPerSet;
    for (const position of stock.positions.filter(row => row.articleId === component.articleId)) {
      const take = Math.min(outstanding, position.available);
      if (!take) continue;
      const slices = policy.mode === "none" ? [{ id: null, quantity: take }]
        : await allocateTrackedStock(tx, scope, position.id, policy, take);
      await tx.inventoryChannelAllocationLine.createMany({ data: slices.map(slice => ({
        ...ids(scope), allocationId: allocation.id, itemId: position.id, traceId: slice.id, quantity: slice.quantity,
      })) });
      outstanding -= take;
      if (!outstanding) break;
    }
    if (outstanding) throw new DomainError("STOCK_UNAVAILABLE", 409);
  }
  await audit(tx, scope, "inventory.channel-stock.allocated", allocation.id, {
    channelId, listingId: input.listingId, quantity, unitCode: stock.unitCode,
  });
  return { receipt: receipt(allocation), replayed: false };
}

/** Read only already backed quantities. Current control, tracking and stock state can fence a previous allocation. */
export async function readChannelStockProjection(
  tx: DbTx,
  scope: Scope,
  channelId: string,
  listingId: string,
  policy: EffectiveStockPolicy,
) {
  const rows = await tx.$queryRaw<{ id: string; quantity: number; revision: number; unitCode: string; remaining: number; budgetEnd: Date | null; covered: boolean; articleId: string; bundleVersionId: string | null; observedQuantity: number | null; consumedQuantity: number; pendingReconciliation: boolean }[]>`
    SELECT allocation.id, (allocation.quantity - allocation."releasedQuantity" - allocation."transferredQuantity") AS quantity,
      (allocation.quantity - allocation."releasedQuantity" - allocation."consumedQuantity") AS remaining,
      allocation.revision, allocation."unitCode", allocation."validUntil" AS "budgetEnd", allocation."articleId", allocation."bundleVersionId",
      allocation."observedQuantity", (allocation."consumedQuantity" - allocation."transferredQuantity") AS "consumedQuantity", allocation."pendingReconciliation",
      channel.status = 'active' AND account.status = 'active' AND installation.status = 'active'
      AND NOT allocation."pendingReconciliation" AND NOT EXISTS (
        SELECT 1 FROM "InventoryChannelAllocationLine" line
        JOIN "FinanceStockItem" stock ON (stock."workspaceId", stock."projectId", stock.id)
          = (line."workspaceId", line."projectId", line."itemId")
        LEFT JOIN "InventoryStockLocation" bin ON (bin."workspaceId", bin."projectId", bin.id)
          = (stock."workspaceId", stock."projectId", stock."stockLocationId")
        LEFT JOIN "InventoryWarehouse" warehouse ON (warehouse."workspaceId", warehouse."projectId", warehouse.id)
          = (bin."workspaceId", bin."projectId", bin."warehouseId")
        LEFT JOIN "InventoryStockTrace" trace ON (trace."workspaceId", trace."projectId", trace."itemId", trace.id)
          = (line."workspaceId", line."projectId", line."itemId", line."traceId")
        LEFT JOIN "InventoryStockLot" lot ON (lot."workspaceId", lot."projectId", lot.id)
          = (trace."workspaceId", trace."projectId", trace."lotId")
        JOIN "InventoryArticle" article ON (article."workspaceId", article."projectId", article.id)
          = (stock."workspaceId", stock."projectId", stock."articleId")
        JOIN "Project" project ON (project."workspaceId", project.id) = (stock."workspaceId", stock."projectId")
        WHERE (line."workspaceId", line."projectId", line."allocationId") = (allocation."workspaceId", allocation."projectId", allocation.id)
          AND line.quantity > line."releasedQuantity" + line."transferredQuantity" AND (
            warehouse.id IS NULL OR NOT warehouse.active OR NOT bin.active OR bin.zone = 'quarantine'
            OR NOT bin."salesEnabled" OR NOT bin."reservationEnabled"
            OR article.lifecycle NOT IN ('active', 'discontinued') OR article."stockMode" <> 'tracked'
            OR inventory_count_blocks_stock(stock."workspaceId", stock."projectId", stock.id)
            OR inventory_channel_bound(stock."workspaceId", stock."projectId", stock.id) > stock."onHand" - stock.reserved - stock.blocked
            OR (trace.id IS NOT NULL AND (
              inventory_channel_bound(stock."workspaceId", stock."projectId", stock.id, trace.id) > trace."onHand" - trace.reserved
              OR (lot."expiresOn" IS NULL AND article."trackingExpiryRequired")
              OR lot."expiresOn" < (CURRENT_TIMESTAMP AT TIME ZONE project.timezone)::date
            ))
            ${policy.stockLocationIds ? Prisma.sql`OR NOT (bin.id = ANY(${policy.stockLocationIds}::uuid[]))` : Prisma.empty}
          )
      ) AS covered
    FROM "InventoryChannelAllocation" allocation
    JOIN "CommerceChannel" channel ON (channel."workspaceId", channel."projectId", channel.id)
      = (allocation."workspaceId", allocation."projectId", allocation."channelId")
    JOIN "CommercePlatformAccount" account ON (account."workspaceId", account."projectId", account.id)
      = (channel."workspaceId", channel."projectId", channel."accountId")
    JOIN "CommerceInstallation" installation ON (installation."workspaceId", installation."projectId", installation.id)
      = (account."workspaceId", account."projectId", account."installationId")
    WHERE (allocation."workspaceId", allocation."projectId", allocation."channelId", allocation."listingId")
      = (${scope.workspaceId}::uuid, ${scope.projectId}::uuid, ${channelId}::uuid, ${listingId}::uuid)
      AND allocation.quantity > allocation."releasedQuantity" + allocation."transferredQuantity"
      ${policy.warehouseIds ? Prisma.sql`AND allocation."warehouseId" = ANY(${policy.warehouseIds}::uuid[])` : Prisma.empty}
    ORDER BY allocation.id
    LIMIT 101
  `;
  if (rows.length > 100) throw new DomainError("COMMERCE_STOCK_FEED_LIMIT", 409);
  const units = new Set(rows.map(row => row.unitCode));
  const pinned = rows.find(row => row.bundleVersionId !== null);
  const currentBundle = pinned ? await activeBundleVersion(tx, scope, pinned.articleId) : undefined;
  const blocked = rows.some(row => !row.covered || (row.bundleVersionId !== null && row.bundleVersionId !== currentBundle?.id));
  const status = !rows.length ? "unknown" : blocked || units.size !== 1 ? "blocked" : "available";
  const sum = rows.reduce((quantity, row) => quantity + row.quantity, 0);
  const publishable = rows.reduce((quantity, row) => quantity + (row.budgetEnd ? 0 : row.remaining), 0);
  return {
    listingId, status, unitCode: units.size === 1 ? rows[0]!.unitCode : null,
    allocatedQuantity: sum,
    consumedQuantity: rows.reduce((quantity, row) => quantity + row.consumedQuantity, 0),
    observedQuantity: rows.length && rows.every(row => row.observedQuantity !== null)
      ? rows.reduce((quantity, row) => quantity + row.observedQuantity!, 0) : null,
    conflictCode: status !== "blocked" ? null
      : rows.some(row => row.pendingReconciliation) ? "COMMERCE_STOCK_RECONCILIATION_REQUIRED" : "STOCK_UNAVAILABLE",
    publishableQuantity: status === "available" ? Math.min(publishable, policy.cap ?? MAX_STOCK_QUANTITY) : 0,
    stockRevision: hash([policy.revision, rows, currentBundle?.id]),
    asOf: new Date().toISOString(),
  };
}
