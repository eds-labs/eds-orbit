import { reservationAutomationPurpose } from "../../platform/tenancy/reservation-automation.ts";
import { authorizedOrderIntake } from "../../platform/tenancy/order-intake.ts";
import { readTrackingPolicy, trackingMovementPrefix } from "./tracking-policy.ts";
import { applyTrackedSalesMovement } from "./tracking-sales.ts";
import { stockHoldKeyPrefix } from "./stock-holds.ts";
import { allocateSalesForReceipt } from "./receipt-allocation.ts";
import {
  MAX_STOCK_QUANTITY,
  readStockLocations,
  stockWithdrawalCapacity,
  readTrackingAvailability,
  withStockAvailability,
} from "./stock-balances.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { z } from "zod";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  ids,
  text,
  key,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import {
  requireLocation,
  validateLegacyLocation,
} from "./stock-location-preferences.ts";
import { requireFreeSku } from "./identifiers.ts";
import { inventoryCode } from "./identity-schemas.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { READ, WRITE } from "./permissions.ts";
import { salesUnitOptions, salesUnitsByArticle } from "./units.ts";
import { articleOperations, canTrackStock } from "./article-policy.ts";
import {
  availableSetLocations,
  publishSetComponentStockChange,
} from "./bundles.ts";
const fail = (code: string): never => {
  throw new DomainError(code, 409);
};
const legacyStock = { articleId: true, stockLocationId: true, blocked: true } as const;
const reservationReceiptKeyPrefix = "reserve-target:";
export const nativeStockMovementOmit = { reservationReceipt: true, blockedDelta: true, stockHoldId: true } as const;
const scopeWhere = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const policyFields = {
  articleType: true,
  lifecycle: true,
  salesEnabled: true,
  purchasingEnabled: true,
  stockMode: true,
} as const;
const found = <T>(v: T | null): T => {
  if (!v) throw new DomainError("NOT_FOUND", 404);
  return v;
};
export async function inventoryActor(tx: DbTx, s: Scope) {
  await requireModule(tx, s);
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  return moduleScope(actor, "inventory");
}

export async function requireInventoryAccess(
  tx: DbTx,
  s: Scope,
  write = false,
) {
  authorize(await inventoryActor(tx, s), write ? WRITE : READ);
}

/** Balances limited to the exact positions of an authorized Sales order. */
export async function reservationStockPositions(
  tx: DbTx,
  s: Scope,
  positionIds: readonly string[],
  write = false,
  options?: { includeArticleIdentity: true },
) {
  const purpose = reservationAutomationPurpose(tx, s);
  const actor = purpose ? s : await inventoryActor(tx, s);
  if (purpose) await requireModule(tx, s);
  else authorize(actor, write ? WRITE : READ);
  const ids = [...new Set(positionIds)];
  const positions = ids.length
    ? await tx.financeStockItem.findMany({
        where: { ...scopeWhere(s), id: { in: ids } },
        select: {
          id: true,
          ...(options?.includeArticleIdentity && { articleId: true }),
          sku: true,
          location: true,
          unit: true,
          stockLocationId: true,
          onHand: true,
          reserved: true,
          blocked: true,
          version: true,
        },
      })
    : [];
  if (positions.length !== ids.length) fail("RESERVATION_POSITION_UNAVAILABLE");
  const [locations, traced] = await Promise.all([
    readStockLocations(tx, s, positions),
    readTrackingAvailability(tx, s, positions),
  ]);
  return {
    canWrite: can(actor, WRITE),
    positions: positions.map((position) =>
      withStockAvailability(position, locations, traced.get(position.id)),
    ),
  };
}
export async function createStockItem(tx: DbTx, s: Scope, raw: unknown) {
  await requireInventoryAccess(tx, s, true);
  const i = z
    .object({ sku: inventoryCode, variant: text, unit: key, location: key })
    .strict()
    .parse(raw);
  const old = await tx.financeStockItem.findFirst({
    where: { projectId: s.projectId, sku: i.sku, location: i.location },
    omit: legacyStock,
  });
  if (old) {
    if (old.variant !== i.variant || old.unit !== i.unit)
      fail("RETRY_CONFLICT");
    return old;
  }
  // An exact legacy position replay is still supported. New stock positions
  // for an existing article require the explicit, UUID-based position route.
  await requireFreeSku(tx, s, i.sku);
  await validateLegacyLocation(tx, s, i.location);
  const article = await tx.inventoryArticle.create({
    data: {
      ...ids(s),
      sku: i.sku,
      name: i.variant,
      unit: i.unit,
      articleType: "stock",
      lifecycle: "active",
      stockMode: "tracked",
      releasedAt: new Date(),
    },
    select: { id: true },
  });
  return tx.financeStockItem.create({
    data: { ...ids(s), ...i, articleId: article.id },
    omit: legacyStock,
  });
}
export const purchaseReceiptKeyPrefix = "purchase-receipt:";
export const purchaseReplacementKeyPrefix = "purchase-replacement:";
export const purchaseReturnKeyPrefix = "purchase-return:";
export const customerReturnInspectionKeyPrefix = "return-inspection:";
export const customerReturnInspectionKinds = {
  receipt: "return_inspection_receipt",
  restock: "return_inspection_restock",
  dispose: "return_inspection_disposal",
} as const;
const stockMovement = z.strictObject({
  externalKey: key,
  kind: z.enum(["receipt", "return", "withdrawal", "adjustment"]),
  delta: z.number().int().min(-1_000_000).max(1_000_000),
  reason: text,
});

export async function moveStock(
  tx: DbTx,
  s: Scope,
  itemId: string,
  raw: unknown,
) {
  await requireInventoryAccess(tx, s, true);
  const i = stockMovement.parse(raw);
  const requestHash = hash({ itemId, ...i });
  const reservationKey = i.externalKey.startsWith(reservationReceiptKeyPrefix);
  const old = await tx.financeStockMovement.findFirst({
    where: {
      ...scopeWhere(s),
      externalKey: i.externalKey,
      ...(reservationKey && { kind: { in: stockMovement.shape.kind.options } }),
    },
    omit: nativeStockMovementOmit,
  });
  if (old) {
    if (old.requestHash !== requestHash) fail("RETRY_CONFLICT");
    await allocateSalesForReceipt(tx, s, old, "replay");
    return old;
  }
  // Reserve the namespaces for new writes while retaining legacy exact replays.
  if (
    reservationKey ||
    i.externalKey.startsWith(purchaseReceiptKeyPrefix) ||
    i.externalKey.startsWith(purchaseReturnKeyPrefix) ||
    i.externalKey.startsWith(purchaseReplacementKeyPrefix) ||
    i.externalKey.startsWith(customerReturnInspectionKeyPrefix) ||
    i.externalKey.startsWith(stockHoldKeyPrefix) ||
    i.externalKey.startsWith(trackingMovementPrefix)
  )
    fail("STOCK_MOVEMENT_KEY_RESERVED");
  const item = found(
    await tx.financeStockItem.findFirst({
      where: { ...scopeWhere(s), id: itemId },
    }),
  );
  const article = await policyArticle(tx, s, item.articleId);
  const blocked = articleOperations(article).stock;
  if (blocked) fail(blocked);
  if (
    !i.delta ||
    ((i.kind === "receipt" || i.kind === "return") && i.delta < 0) ||
    (i.kind === "withdrawal" && i.delta > 0)
  )
    fail("MOVEMENT_INVALID");
  if (item.stockLocationId) await requireLocation(tx, s, item.stockLocationId);
  return appendPhysicalStockMovement(tx, s, item, { ...i, requestHash });
}

/** Internal Inventory writer. Callers authorize the operation and reconcile its replay before appending. */
export async function appendPhysicalStockMovement(
  tx: DbTx,
  scope: Scope,
  item: {
    id: string;
    articleId: string;
    onHand: number;
    reserved: number;
    blocked: number;
    inspectionOnHand?: number;
  },
  movement: Omit<z.output<typeof stockMovement>, "kind"> & {
    id?: string;
    requestHash: string;
    kind:
      | z.output<typeof stockMovement>["kind"]
      | "transfer_out" | "transfer_in" | "transfer_return" | "correction"
      | (typeof customerReturnInspectionKinds)[keyof typeof customerReturnInspectionKinds];
    inspectionDelta?: number;
    deferSalesAllocation?: true;
  },
  auditAction = "sales.stock.moved",
  tracked?: true,
) {
  if (!tracked && (await readTrackingPolicy(tx, scope, item.articleId)).mode !== "none")
    fail("STOCK_TRACKING_DETAILS_REQUIRED");
  const onHand = item.onHand + movement.delta;
  if (onHand < item.reserved + item.blocked || onHand > MAX_STOCK_QUANTITY)
    fail("STOCK_UNAVAILABLE");
  if (movement.delta < 0 && movement.kind !== "correction" && movement.kind !== "adjustment"
    && -movement.delta > await stockWithdrawalCapacity(tx, scope, item.id))
    fail("STOCK_UNAVAILABLE");
  const { inspectionDelta } = movement;
  if (inspectionDelta !== undefined) {
    if (item.inspectionOnHand === undefined)
      throw new DomainError("RETURN_INSPECTION_POSITION_INVALID", 409);
    const inspection = item.inspectionOnHand + inspectionDelta;
    if (inspection < 0 || inspection > MAX_STOCK_QUANTITY)
      fail("RETURN_INSPECTION_STOCK_UNAVAILABLE");
  }
  await tx.financeStockItem.update({
    where: { id: item.id },
    data: {
      onHand: { increment: movement.delta },
      ...(inspectionDelta !== undefined && {
        inspectionOnHand: { increment: inspectionDelta },
      }),
      version: { increment: 1 },
    },
  });
  const { id, deferSalesAllocation, ...fields } = movement;
  const row = await tx.financeStockMovement.create({
    data: {
      ...ids(scope),
      ...fields,
      ...(id ? { id } : {}),
      itemId: item.id,
      reservedDelta: 0,
    },
    omit: nativeStockMovementOmit,
  });
  await audit(tx, scope, auditAction, row.id, {
    itemId: item.id,
    kind: movement.kind,
    ...(inspectionDelta !== undefined && {
      inspectionDelta,
      source: movement.reason,
    }),
  });
  if (movement.delta)
    await publishSetComponentStockChange(tx, scope, {
      articleId: item.articleId,
      stockItemId: item.id,
      movementId: row.id,
    });
  if (!tracked && !deferSalesAllocation)
    await allocateSalesForReceipt(tx, scope, row);
  return row;
}

export function withPhysicalStockBalance<
  Position extends { onHand: number; inspectionOnHand: number },
>(position: Position) {
  return {
    ...position,
    physicalOnHand: position.onHand + position.inspectionOnHand,
  };
}

export async function listItems(tx: DbTx, s: Scope) {
  await requireInventoryAccess(tx, s);
  const items = await tx.financeStockItem.findMany({
    where: { projectId: s.projectId },
    omit: legacyStock,
  });
  return items.map(withPhysicalStockBalance);
}
export async function itemReference(tx: DbTx, s: Scope, id: string) {
  await requireInventoryAccess(tx, s);
  return found(
    await tx.financeStockItem.findFirst({
      where: { projectId: s.projectId, id },
      omit: legacyStock,
    }),
  );
}
async function policyArticle(tx: DbTx, s: Scope, id: string) {
  return found(
    await tx.inventoryArticle.findFirst({
      where: { ...scopeWhere(s), id },
      select: { id: true, unit: true, baseUnitCode: true, ...policyFields },
    }),
  );
}

type OfferReference = { itemId: string } | { articleId: string };

/** A stored offer grant can authorize buyer acceptance without Inventory
 * membership. Only eligibility is shared across this module boundary. */
export async function assertOfferReferences(
  tx: DbTx,
  s: Scope,
  references: OfferReference[],
  operation: "new" | "accept",
) {
  if (!references.length) return [];
  if (operation === "new" && !authorizedOrderIntake(tx, s)) await requireInventoryAccess(tx, s);
  else await requireModule(tx, s);
  const articleTypes: string[] = [];
  for (const reference of references) {
    const { article } = await checkOfferReference(tx, s, reference);
    articleTypes.push(article.articleType);
  }
  return articleTypes;
}

async function checkOfferReference(
  tx: DbTx,
  s: Scope,
  reference: OfferReference,
) {
  const position =
    "itemId" in reference
      ? found(
          await tx.financeStockItem.findFirst({
            where: { ...scopeWhere(s), id: reference.itemId },
            select: { articleId: true, unit: true },
          }),
        )
      : null;
  const articleId =
    "articleId" in reference ? reference.articleId : position!.articleId;
  const article = await policyArticle(tx, s, articleId);
  const blocked = articleOperations(article).sale;
  if (blocked) fail(blocked);
  if ("itemId" in reference) {
    if (!canTrackStock(article)) fail("ARTICLE_STOCK_DISABLED");
  }
  return { article, legacyUnit: position?.unit ?? article.unit };
}

/** Bind a master reference only when a physical order is materialized. */
export async function resolveSalesStockPosition(
  tx: DbTx,
  s: Scope,
  articleId: string,
  expectedTracked?: boolean,
) {
  await requireModule(tx, s);
  const article = await policyArticle(tx, s, articleId.toLowerCase());
  const tracked = canTrackStock(article);
  if (expectedTracked !== undefined && expectedTracked !== tracked)
    fail("SALE_ARTICLE_STOCK_MODE_CHANGED");
  if (!tracked) return null;
  const blocked = articleOperations(article).sale;
  if (blocked) fail(blocked);
  const positions = await tx.financeStockItem.findMany({
    where: { ...scopeWhere(s), articleId: article.id },
    select: { id: true },
    take: 2,
  });
  if (!positions.length) fail("SALE_STOCK_POSITION_REQUIRED");
  if (positions.length !== 1) fail("SALE_STOCK_POSITION_AMBIGUOUS");
  return positions[0]!.id;
}

export async function offerUnitSource(
  tx: DbTx,
  s: Scope,
  reference: OfferReference,
) {
  if (authorizedOrderIntake(tx, s)) await requireModule(tx, s);
  else await requireInventoryAccess(tx, s);
  return checkOfferReference(tx, s, reference);
}

export async function offerCatalog(tx: DbTx, s: Scope) {
  await requireInventoryAccess(tx, s);
  const where = scopeWhere(s);
  const articles = await tx.inventoryArticle.findMany({
    where,
    select: {
      id: true,
      sku: true,
      name: true,
      unit: true,
      baseUnitCode: true,
      ...policyFields,
    },
    orderBy: [{ sku: "asc" }, { id: "asc" }],
  });
  const sellable = articles.filter(
    (article) => !articleOperations(article).sale,
  );
  const tracked = new Map(
    sellable.filter(canTrackStock).map((article) => [article.id, article]),
  );
  const unitsByArticle = await salesUnitsByArticle(
    tx,
    s,
    sellable.map(({ id }) => id),
  );
  const sets = sellable.filter((article) => article.articleType === "bundle");
  const setLocations = await availableSetLocations(
    tx,
    s,
    sets.map(({ id }) => id),
  );
  const stock = await tx.financeStockItem.findMany({
    where,
    orderBy: [{ sku: "asc" }, { location: "asc" }, { id: "asc" }],
  });
  return {
    stockArticles: [...tracked.values()].map((article) => {
      const { id, sku, name, unit } = article;
      return {
        id,
        sku,
        name,
        unit,
        ...salesUnitOptions(article, unitsByArticle.get(id) ?? []),
      };
    }),
    items: stock.flatMap((row) => {
      const { articleId } = row;
      const article = tracked.get(articleId);
      return article
        ? [
            {
              ...row,
              ...salesUnitOptions(
                article,
                unitsByArticle.get(articleId) ?? [],
                row.unit,
              ),
            },
          ]
        : [];
    }),
    nonstockArticles: sellable
      .filter(
        (article) =>
          article.stockMode === "none" && article.articleType !== "bundle",
      )
      .map((article) => {
        const { id, sku, name, unit } = article;
        return {
          id,
          sku,
          name,
          unit,
          ...salesUnitOptions(article, unitsByArticle.get(id) ?? []),
        };
      }),
    setArticles: sets.flatMap((article) => {
      const { id, sku, name, unit } = article;
      const locations = setLocations.get(id);
      return locations
        ? [{ id, sku, name, unit, locations, ...salesUnitOptions(article, []) }]
        : [];
    }),
  };
}

export async function movementStatus(
  tx: DbTx,
  s: Scope,
  itemId: string,
  rawKey: unknown,
) {
  await requireInventoryAccess(tx, s, true);
  const externalKey = key
    .refine((value) => !value.includes("\0"))
    .parse(rawKey);
  const where = { workspaceId: s.workspaceId, projectId: s.projectId };
  found(
    await tx.financeStockItem.findFirst({
      where: { ...where, id: itemId },
      select: { id: true },
    }),
  );
  const movement = await tx.financeStockMovement.findFirst({
    where: {
      ...where,
      itemId,
      externalKey,
      ...(externalKey.startsWith(reservationReceiptKeyPrefix) && {
        kind: { in: stockMovement.shape.kind.options },
      }),
    },
    select: {
      id: true,
      itemId: true,
      externalKey: true,
      kind: true,
      delta: true,
      inspectionDelta: true,
      reason: true,
    },
  });
  return { movement };
}
export async function reservationReplay(
  tx: DbTx,
  s: Scope,
  prefix: string,
  requestHash: string,
) {
  await requireInventoryAccess(tx, s, true);
  const old = await tx.financeStockMovement.findFirst({
    where: { ...scopeWhere(s), externalKey: { startsWith: prefix } },
    select: { requestHash: true },
  });
  if (old && old.requestHash !== requestHash) fail("RETRY_CONFLICT");
  return !!old;
}
export function reservationReceiptKeys(externalKey: string) {
  const prefix = `${reservationReceiptKeyPrefix}${hash(externalKey)}:`;
  return { prefix, key: prefix + "receipt" };
}

/** Read the receipt marker in the same journal as the corresponding movements. */
export async function readReservationReceipt(
  tx: DbTx,
  s: Scope,
  externalKey: string,
) {
  await requireInventoryAccess(tx, s, true);
  return tx.financeStockMovement.findFirst({
    where: {
      ...scopeWhere(s),
      externalKey,
      kind: { in: ["reservation", "cancellation"] },
    },
    select: { reason: true, requestHash: true, reservationReceipt: true },
  });
}

export async function applyStockDelta(
  tx: DbTx,
  s: Scope,
  input: {
    itemId: string;
    externalKey: string;
    requestHash: string;
    kind: "reservation" | "delivery" | "cancellation";
    delta: number;
    reservedDelta: number;
    reason: string;
    reservationReceipt?: Prisma.InputJsonValue;
    ownerLineId?: string;
    exactTraces?: { id: string; quantity: number }[];
  },
) {
  const purpose = reservationAutomationPurpose(tx, s);
  if (purpose) {
    await requireModule(tx, s);
    if (!input.ownerLineId || input.delta !== 0 ||
      (purpose === "expiry"
        ? input.kind !== "cancellation" || input.reservedDelta >= 0
        : input.kind !== "reservation" || input.reservedDelta <= 0))
      throw new DomainError("FORBIDDEN", 403);
  } else {
    await requireInventoryAccess(tx, s, true);
  }
  const old = await tx.financeStockMovement.findFirst({
    where: { ...scopeWhere(s), externalKey: input.externalKey },
    omit: nativeStockMovementOmit,
  });
  if (old) {
    if (old.requestHash !== input.requestHash) fail("RETRY_CONFLICT");
    return old;
  }
  // Only a committed Sales workflow reaches this contract. Its scoped line
  // is authoritative for the position and the requested movement.
  const item = found(
    await tx.financeStockItem.findFirst({
      where: { ...scopeWhere(s), id: input.itemId },
    }),
  );
  if (!canTrackStock(await policyArticle(tx, s, item.articleId)))
    fail("ARTICLE_STOCK_DISABLED");
  if (input.reservedDelta > 0 || (input.delta < 0 && input.reservedDelta === 0)) {
    const locations = await readStockLocations(tx, s, [item]);
    const eligibility = withStockAvailability(item, locations);
    if (input.reservedDelta > 0 && !eligibility.reservationEligible)
      fail("STOCK_LOCATION_NOT_RESERVABLE");
    if (input.delta < 0 && input.reservedDelta === 0 && !eligibility.salesEligible)
      fail("STOCK_LOCATION_NOT_SELLABLE");
  }
  const newDemand = input.reservedDelta - input.delta;
  if (newDemand > 0 && newDemand > await stockWithdrawalCapacity(tx, s, item.id))
    fail("STOCK_UNAVAILABLE");
  const onHand = item.onHand + input.delta,
    reserved = item.reserved + input.reservedDelta;
  if (
    onHand < 0 ||
    onHand > MAX_STOCK_QUANTITY ||
    reserved < 0 ||
    reserved + item.blocked > onHand
  )
    fail("STOCK_UNAVAILABLE");
  if (input.delta || input.reservedDelta) {
    await tx.financeStockItem.update({
      where: { id: item.id },
      data: { onHand, reserved, version: { increment: 1 } },
    });
  }
  const { ownerLineId, exactTraces, ...movement } = input;
  const row = await tx.financeStockMovement.create({
    data: { ...ids(s), ...movement },
    omit: nativeStockMovementOmit,
  });
  if (input.delta || input.reservedDelta) {
    const policy = await readTrackingPolicy(tx, s, item.articleId);
    await applyTrackedSalesMovement(tx, s, policy, {
      ...movement,
      ownerLineId,
      exactTraces,
      movementId: row.id,
    });
    await publishSetComponentStockChange(tx, s, {
      articleId: item.articleId,
      stockItemId: item.id,
      movementId: row.id,
    });
  }
  return row;
}
