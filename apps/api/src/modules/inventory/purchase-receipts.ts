import { z } from "zod";
import { MAX_STOCK_QUANTITY } from "./stock-balances.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { registeredPurchaseReceiptOrigin } from "../../platform/modules/contributions.ts";
import { DomainError, hash } from "../../shared.ts";
import { articleOperations, canTrackStock } from "./article-policy.ts";
import { assertProductOperation } from "./regulatory-operations.ts";
import {
  appendPhysicalStockMovement,
  nativeStockMovementOmit,
  purchaseReceiptKeyPrefix,
  requireInventoryAccess,
} from "./service.ts";
import { effectiveBaseUnit } from "./units.ts";
import { readTrackingPolicy } from "./tracking-policy.ts";
import {
  allocateSalesForReceipt,
  allocateSalesForReceipts,
  salesReceiptAllocationEnabled,
} from "./receipt-allocation.ts";

const decimalQuantity = /^\d{1,12}(?:\.\d{1,6})?$/;
const ratioPart = /^[1-9]\d{0,17}$/;
const receiptLineId = z.uuid().toLowerCase();
const scopedTo = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

/** Convert a quantity using the issued order's frozen order-to-stock ratio. */
export function purchaseStockQuantity(
  quantity: string,
  { numerator, denominator }: { numerator: string; denominator: string },
): number {
  if (
    !decimalQuantity.test(quantity) ||
    !ratioPart.test(numerator) ||
    !ratioPart.test(denominator)
  ) {
    throw new DomainError("PURCHASE_QUANTITY_INCOMPATIBLE", 422);
  }
  const [whole, fraction = ""] = quantity.split(".");
  const units = BigInt(whole + fraction) * BigInt(numerator);
  const factor = 10n ** BigInt(fraction.length) * BigInt(denominator);
  const result = units / factor;
  if (
    units % factor !== 0n ||
    result < 1n ||
    result > BigInt(MAX_STOCK_QUANTITY)
  ) {
    throw new DomainError("PURCHASE_QUANTITY_INCOMPATIBLE", 422);
  }
  return Number(result);
}

async function purchaseArticle(tx: DbTx, scope: Scope, articleId: string) {
  const article = await tx.inventoryArticle.findFirst({
    where: { ...scopedTo(scope), id: articleId },
    select: {
      id: true,
      unit: true,
      baseUnitCode: true,
      articleType: true,
      lifecycle: true,
      salesEnabled: true,
      purchasingEnabled: true,
      stockMode: true,
    },
  });
  if (!article) throw new DomainError("NOT_FOUND", 404);
  const blocked = articleOperations(article).purchase;
  if (blocked) throw new DomainError(blocked, 409);
  if (!canTrackStock(article))
    throw new DomainError("ARTICLE_STOCK_DISABLED", 409);
  const baseUnitCode = effectiveBaseUnit(article);
  if (!baseUnitCode) throw new DomainError("INVENTORY_UNIT_INCOMPATIBLE", 409);
  return { id: article.id, unit: article.unit, baseUnitCode };
}

export async function assertPurchasingStockArticle(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  baseUnitCode: string,
) {
  await requireInventoryAccess(tx, scope);
  const article = await purchaseArticle(tx, scope, articleId);
  if (article.baseUnitCode !== baseUnitCode)
    throw new DomainError("INVENTORY_UNIT_INCOMPATIBLE", 409);
  await assertNativePurchaseTrackingSupport(tx, scope, articleId);
}

/** Run after the Purchasing owner has authorized the native intake commitment. */
export async function assertNativePurchaseTrackingSupport(
  tx: DbTx,
  scope: Scope,
  articleId: string,
) {
  if ((await readTrackingPolicy(tx, scope, articleId)).mode !== "none")
    throw new DomainError("TRACKED_PURCHASE_RECEIPT_UNSUPPORTED", 409);
}

export function assertPurchaseReceiptAuthority(tx: DbTx, scope: Scope) {
  return requireInventoryAccess(tx, scope, true);
}

export async function listPurchaseStockPositions(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  warehouseId?: string,
) {
  await assertPurchaseReceiptAuthority(tx, scope);
  const article = await purchaseArticle(tx, scope, articleId);
  const locations = warehouseId
    ? await tx.inventoryStockLocation.findMany({
        where: { ...scopedTo(scope), warehouseId, active: true },
        select: { id: true },
      })
    : null;
  return tx.financeStockItem.findMany({
    where: {
      ...scopedTo(scope), articleId: article.id, unit: article.unit,
      ...(locations ? { stockLocationId: { in: locations.map(({ id }) => id) } } : {}),
    },
    select: { id: true, location: true, unit: true },
    orderBy: [{ location: "asc" }, { id: "asc" }],
  });
}

/** The Purchasing owner supplies a persisted receipt line in this same project transaction. */
export async function postCommittedPurchaseReceipt(
  tx: DbTx,
  scope: Scope,
  lineId: string,
  options?: { deferSalesAllocation: true },
) {
  await assertPurchaseReceiptAuthority(tx, scope);
  const id = receiptLineId.parse(lineId);
  const resolve = registeredPurchaseReceiptOrigin();
  if (!resolve)
    throw new DomainError("PURCHASE_RECEIPT_ORIGIN_UNAVAILABLE", 409);
  return appendCommittedPurchaseInbound(
    tx,
    scope,
    id,
    await resolve(tx, scope, id),
    {
      keyPrefix: purchaseReceiptKeyPrefix,
      referenceKind: "purchase_receipt",
      auditAction: "inventory.purchase.received",
      ...options,
    },
  );
}

/** Allocate only after every physical line of the Purchasing receipt is
 * visible in the same project transaction. A replay may recover a prior
 * allocation failure without creating another stock movement. */
export async function allocateSalesForPostedPurchaseReceipt(
  tx: DbTx,
  scope: Scope,
  receiptLineIds: readonly string[],
  replay?: "replay",
) {
  if (!receiptLineIds.length || !salesReceiptAllocationEnabled()) return;
  await assertPurchaseReceiptAuthority(tx, scope);
  const ids = [...new Set(receiptLineIds.map((id) => receiptLineId.parse(id)))];
  const movements = await tx.financeStockMovement.findMany({
    where: {
      ...scopedTo(scope),
      id: { in: ids },
      externalKey: { in: ids.map((id) => purchaseReceiptKeyPrefix + id) },
      kind: "receipt",
      delta: { gt: 0 },
    },
    select: { id: true, itemId: true, kind: true, delta: true, externalKey: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  await allocateSalesForReceipts(
    tx,
    scope,
    movements.filter(
      ({ externalKey, id }) => externalKey === purchaseReceiptKeyPrefix + id,
    ),
    replay,
  );
}

/** Inventory-internal writer for a resolved, immutable Purchasing receipt origin. */
export async function appendCommittedPurchaseInbound(
  tx: DbTx,
  scope: Scope,
  id: string,
  origin: {
    orderId: string;
    receiptId: string;
    articleId: string;
    stockPositionId: string;
    stockQuantity: number;
    baseUnitCode: string;
    country: string;
  },
  operation: {
    keyPrefix: string;
    referenceKind: "purchase_receipt" | "purchase_replacement_receipt";
    auditAction: string;
    deferSalesAllocation?: true;
  },
) {
  const {
    orderId,
    receiptId,
    articleId,
    stockPositionId,
    stockQuantity,
    baseUnitCode,
    country,
  } = origin;
  if (
    !Number.isInteger(stockQuantity) ||
    stockQuantity < 1 ||
    stockQuantity > MAX_STOCK_QUANTITY
  )
    throw new DomainError("PURCHASE_QUANTITY_INCOMPATIBLE", 422);
  const externalKey = operation.keyPrefix + id;
  const requestHash = hash({
    id,
    orderId,
    receiptId,
    articleId,
    stockPositionId,
    stockQuantity,
    baseUnitCode,
    country,
  });
  const where = scopedTo(scope);
  const prior = await tx.financeStockMovement.findFirst({
    where: { ...where, externalKey },
    omit: nativeStockMovementOmit,
  });
  if (prior) {
    if (
      prior.id !== id ||
      prior.itemId !== stockPositionId ||
      prior.kind !== "receipt" ||
      prior.delta !== stockQuantity ||
      prior.reservedDelta !== 0 ||
      prior.reason !== receiptId ||
      prior.requestHash !== requestHash
    )
      throw new DomainError("RETRY_CONFLICT", 409);
    if (!operation.deferSalesAllocation)
      await allocateSalesForReceipt(tx, scope, prior, "replay");
    return prior;
  }
  const position = await tx.financeStockItem.findFirst({
    where: { ...where, id: stockPositionId },
    select: {
      id: true,
      articleId: true,
      unit: true,
      onHand: true,
      reserved: true,
      blocked: true,
    },
  });
  if (!position) throw new DomainError("NOT_FOUND", 404);
  if (position.articleId !== articleId)
    throw new DomainError("PURCHASE_POSITION_INCOMPATIBLE", 409);
  const article = await purchaseArticle(tx, scope, articleId);
  if (article.baseUnitCode !== baseUnitCode || position.unit !== article.unit)
    throw new DomainError("INVENTORY_UNIT_INCOMPATIBLE", 409);
  await assertProductOperation(tx, scope, {
    action: "order",
    items: [
      {
        articleId: article.id,
        quantity: String(stockQuantity),
        unit: article.baseUnitCode,
      },
    ],
    destinationCountry: country,
    reference: { kind: operation.referenceKind, id: receiptId },
  });
  return appendPhysicalStockMovement(
    tx,
    scope,
    position,
    {
      id,
      externalKey,
      requestHash,
      kind: "receipt",
      delta: stockQuantity,
      reason: receiptId,
      ...(operation.deferSalesAllocation && { deferSalesAllocation: true }),
    },
    operation.auditAction,
  );
}
