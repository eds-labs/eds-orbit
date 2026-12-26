import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { type DbTx, withSavepoint } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  registeredSalesOrderReviewReceipts, registeredSalesReceiptAllocation,
} from "../../platform/modules/contributions.ts";
import { audit, DomainError } from "../../shared.ts";
import { canTrackStock } from "./article-policy.ts";
import { readStockLocations } from "./stock-balances.ts";
import { trackingSlices } from "./tracking-policy.ts";

const failedAllocation = "inventory.receipt.sales_allocation_failed";

export function salesReceiptAllocationEnabled() {
  return loadConfig().ORBIT_SALES_AUTO_RESERVE_RECEIPTS === "true";
}

type ReceiptMovement = {
  id: string;
  itemId: string;
  kind: string;
  delta: number;
};

/** Verify the immutable ledger origin before a platform-registered Sales
 * allocation uses a movement. Inventory writes recheck the caller's authority. */
export async function readSalesAllocationReceipt(
  tx: DbTx,
  scope: Scope,
  { movementId, stockItemId }: { movementId: string; stockItemId: string },
): Promise<{ quantity: number; createdAt: Date } | null> {
  const { workspaceId, projectId } = scope;
  const tenant = { workspaceId, projectId };
  const row = await tx.financeStockMovement.findFirst({
    where: {
      ...tenant,
      id: movementId,
      itemId: stockItemId,
      kind: "receipt",
      delta: { gt: 0 },
      inspectionDelta: 0,
      reservedDelta: 0,
      blockedDelta: 0,
      stockHoldId: null,
    },
    select: { delta: true, createdAt: true },
  });
  if (!row) return null;
  const item = await tx.financeStockItem.findFirst({
    where: { ...tenant, id: stockItemId },
    select: { articleId: true, stockLocationId: true },
  });
  if (!item?.stockLocationId) return null;
  const article = await tx.inventoryArticle.findFirst({
    where: { ...tenant, id: item.articleId },
    select: {
      articleType: true,
      stockMode: true,
      trackingMode: true,
      trackingExpiryRequired: true,
    },
  });
  // A component may be physically reservable for an existing set order
  // even when unavailable as a standalone Sales article.
  if (!article || article.articleType !== "stock" || !canTrackStock(article))
    return null;
  const locations = await readStockLocations(tx, scope, [item]);
  if (!locations.get(item.stockLocationId)?.reservationEligible) return null;

  if (article.trackingMode === "none")
    return { quantity: row.delta, createdAt: row.createdAt };

  // An expired or depleted receipt must not trigger allocation of unrelated
  // earlier traces at the same stock position.
  const traces = await trackingSlices(tx, scope, {
    itemId: stockItemId,
    receiptMovementId: movementId,
  });
  const available = traces.reduce(
    (quantity, trace) =>
      quantity +
      (!article.trackingExpiryRequired || trace.expiresOn !== null
        ? Math.max(trace.available, 0)
        : 0),
    0,
  );
  return available > 0
    ? { quantity: Math.min(row.delta, available), createdAt: row.createdAt }
    : null;
}

/** Called by the Inventory ledger writer after sellable balances and traces
 * have been posted. The Sales consumer runs under the same project lock. */
export function allocateSalesForReceipt(
  tx: DbTx,
  scope: Scope,
  movement: ReceiptMovement,
  replay?: "replay",
) {
  return allocateSalesForReceipts(tx, scope, [movement], replay);
}

/** Reserving a set can require stock from several lines of one receipt, so
 * present their validated origins to Sales as one priority decision. */
export async function allocateSalesForReceipts(
  tx: DbTx,
  scope: Scope,
  movements: readonly ReceiptMovement[],
  replay?: "replay",
) {
  const receipts = movements.filter(
    ({ kind, delta }) => kind === "receipt" && delta > 0,
  );
  if (!receipts.length) return;
  const allocate = salesReceiptAllocationEnabled() ? registeredSalesReceiptAllocation() : undefined;
  const wakeReviews = !replay && loadConfig().ORBIT_SALES_ORDER_REVIEW === "true"
    ? registeredSalesOrderReviewReceipts() : undefined;
  if (!allocate && !wakeReviews) return;

  const { workspaceId, projectId } = scope;
  const tenant = { workspaceId, projectId };
  if (
    replay &&
    !(await tx.auditEvent.findFirst({
      where: {
        ...tenant,
        action: failedAllocation,
        resourceId: { in: receipts.map(({ id }) => id) },
      },
      select: { id: true },
    }))
  )
    return;

  async function reportAllocationFailure(error: unknown) {
    const code = error instanceof DomainError && /^[A-Z0-9_]{1,80}$/u.test(error.code)
      ? error.code : "SALES_RECEIPT_ALLOCATION_FAILED";
    for (const { id, itemId } of receipts)
      await audit(tx, scope, failedAllocation, id, { stockItemId: itemId, code });
  }

  await withSavepoint(
    tx,
    async () => {
      const confirmed: { movementId: string; stockItemId: string; quantity: number }[] = [];
      for (const { id, itemId } of receipts) {
        const origin = { movementId: id, stockItemId: itemId };
        const receipt = await readSalesAllocationReceipt(tx, scope, origin);
        if (receipt) confirmed.push({ ...origin, quantity: receipt.quantity });
      }
      if (!confirmed.length) return;
      if (allocate) await withSavepoint(tx,
        () => allocate(tx, scope, confirmed),
        (error) => reportAllocationFailure(error),
      );
      if (wakeReviews) await withSavepoint(tx,
        () => wakeReviews(tx, scope, confirmed),
        async (error) => {
          const code = error instanceof DomainError ? error.code : "SALES_ORDER_REVIEW_RECEIPT_FAILED";
          for (const { id } of receipts)
            await audit(tx, scope, "inventory.receipt.sales_review_wake_failed", id, { code });
        },
      );
    },
    reportAllocationFailure,
  );
}
