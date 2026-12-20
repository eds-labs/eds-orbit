import { z } from "zod";
import { MAX_STOCK_QUANTITY } from "./stock-balances.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { registeredSupplierReturnOrigin } from "../../platform/modules/contributions.ts";
import { DomainError, hash } from "../../shared.ts";
import { canTrackStock } from "./article-policy.ts";
import { assertProductOperation } from "./regulatory-operations.ts";
import {
  appendPhysicalStockMovement,
  nativeStockMovementOmit,
  purchaseReceiptKeyPrefix,
  purchaseReturnKeyPrefix,
  requireInventoryAccess,
} from "./service.ts";
import { effectiveBaseUnit } from "./units.ts";

export function assertSupplierReturnAuthority(tx: DbTx, scope: Scope) {
  return requireInventoryAccess(tx, scope, true);
}

function missingOrigin(): never {
  throw new DomainError("SUPPLIER_RETURN_ORIGIN_INVALID", 409);
}

/** Issue a physical withdrawal for a persisted supplier return in the project transaction. */
export async function postCommittedSupplierReturn(
  tx: DbTx,
  scope: Scope,
  lineId: string,
) {
  await assertSupplierReturnAuthority(tx, scope);
  const id = z.uuid().toLowerCase().parse(lineId);
  const resolve = registeredSupplierReturnOrigin();
  if (!resolve)
    throw new DomainError("SUPPLIER_RETURN_ORIGIN_UNAVAILABLE", 409);
  const origin = await resolve(tx, scope, id);
  const {
    returnId,
    receiptId,
    sourceReceiptLineId,
    sourceStockQuantity,
    articleId,
    stockPositionId,
    stockQuantity,
    baseUnitCode,
    destinationCountry,
  } = origin;
  if (
    !Number.isInteger(stockQuantity) ||
    stockQuantity < 1 ||
    stockQuantity > MAX_STOCK_QUANTITY ||
    stockQuantity > sourceStockQuantity
  )
    missingOrigin();

  const where = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const externalKey = purchaseReturnKeyPrefix + id;
  const requestHash = hash({ id, ...origin });
  const prior = await tx.financeStockMovement.findFirst({
    where: { ...where, externalKey },
    omit: nativeStockMovementOmit,
  });
  if (prior) {
    if (
      prior.id !== id ||
      prior.itemId !== stockPositionId ||
      prior.kind !== "withdrawal" ||
      prior.delta !== -stockQuantity ||
      prior.reservedDelta !== 0 ||
      prior.reason !== returnId ||
      prior.requestHash !== requestHash
    )
      throw new DomainError("RETRY_CONFLICT", 409);
    return prior;
  }

  const original = await tx.financeStockMovement.findFirst({
    where: { ...where, id: sourceReceiptLineId },
  });
  if (
    !original ||
    original.externalKey !== purchaseReceiptKeyPrefix + sourceReceiptLineId ||
    original.itemId !== stockPositionId ||
    original.kind !== "receipt" ||
    original.delta !== sourceStockQuantity ||
    original.reservedDelta !== 0 ||
    original.reason !== receiptId
  )
    missingOrigin();

  const [position, article] = await Promise.all([
    tx.financeStockItem.findFirst({
      where: { ...where, id: stockPositionId, articleId },
      select: {
        id: true,
        articleId: true,
        unit: true,
        onHand: true,
        reserved: true,
        blocked: true,
      },
    }),
    tx.inventoryArticle.findFirst({
      where: { ...where, id: articleId },
      select: {
        id: true,
        unit: true,
        baseUnitCode: true,
        articleType: true,
        stockMode: true,
      },
    }),
  ]);
  if (!position || !article) missingOrigin();
  // Returning a posted receipt can correct stock even after the article is closed to new purchases.
  if (!canTrackStock(article))
    throw new DomainError("ARTICLE_STOCK_DISABLED", 409);
  if (
    effectiveBaseUnit(article) !== baseUnitCode ||
    position.unit !== article.unit
  )
    throw new DomainError("INVENTORY_UNIT_INCOMPATIBLE", 409);

  await assertProductOperation(tx, scope, {
    action: "return_transport",
    items: [{ articleId, quantity: String(stockQuantity), unit: baseUnitCode }],
    destinationCountry,
    reference: { kind: "purchase_return", id: returnId },
  });
  return appendPhysicalStockMovement(
    tx,
    scope,
    position,
    {
      id,
      externalKey,
      requestHash,
      kind: "withdrawal",
      delta: -stockQuantity,
      reason: returnId,
    },
    "inventory.purchase.returned",
  );
}
