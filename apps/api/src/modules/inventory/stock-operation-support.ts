import type { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import { audit, hash } from "../../shared.ts";
import { articleOperations } from "./article-policy.ts";
import { appendPhysicalStockMovement } from "./service.ts";
import { stockWithdrawalCapacity } from "./stock-balances.ts";
import { MAX_STOCK_QUANTITY } from "./stock-balances.ts";
import { requireLocation } from "./stock-location-preferences.ts";
import { trackingMovementPrefix } from "./tracking-policy.ts";

import { stockOperationError, stockTenant } from "./stock-transit-guard.ts";

export const stockCorrectionReversalKey = (movementId: string) =>
  trackingMovementPrefix + "correction:reversal:" + movementId;

export async function operationPosition(
  tx: DbTx,
  scope: Scope,
  itemId: string,
) {
  const tenant = stockTenant(scope);
  const item = await tx.financeStockItem.findFirst({
    where: { ...tenant, id: itemId },
  });
  if (!item) stockOperationError("NOT_FOUND", 404);
  if (!item.stockLocationId) stockOperationError("STOCK_LOCATION_UNAVAILABLE");
  const bin = await requireLocation(tx, scope, item.stockLocationId);
  const warehouse = await tx.inventoryWarehouse.findFirstOrThrow({
    where: { ...tenant, id: bin.warehouseId },
    select: { type: true, version: true },
  });
  if (warehouse.type !== "standard" || bin.zone === "quarantine")
    stockOperationError("STOCK_OPERATION_LOCATION_UNSUPPORTED");
  const article = await tx.inventoryArticle.findFirstOrThrow({
    where: { ...tenant, id: item.articleId },
    select: {
      articleType: true,
      stockMode: true,
      lifecycle: true,
      salesEnabled: true,
      purchasingEnabled: true,
    },
  });
  const blocked = articleOperations(article).stock;
  if (blocked) stockOperationError(blocked);
  return { item, bin, warehouse };
}

export async function exactOperationTrace(
  tx: DbTx,
  scope: Scope,
  itemId: string,
  traceId: string,
) {
  const trace = await tx.inventoryStockTrace.findFirst({
    where: { ...stockTenant(scope), itemId, id: traceId },
  });
  if (!trace) stockOperationError("NOT_FOUND", 404);
  return trace;
}

export type OperationPosition = Awaited<
  ReturnType<typeof operationPosition>
>["item"];
export type OperationTrace = Awaited<ReturnType<typeof exactOperationTrace>>;

export function assertOperationBalance(item: OperationPosition, delta: number) {
  if (
    item.onHand + delta < item.reserved + item.blocked ||
    item.onHand + delta > MAX_STOCK_QUANTITY
  )
    stockOperationError("STOCK_UNAVAILABLE");
}

export async function oldStockOperation<T>(
  tx: DbTx,
  scope: Scope,
  requestId: string,
  requestHash: string,
  view: z.ZodType<T>,
) {
  const row = await tx.inventoryStockTransferEvent.findFirst({
    where: { ...stockTenant(scope), requestId },
    select: { requestHash: true, payload: true },
  });
  if (!row) return null;
  if (row.requestHash !== requestHash) stockOperationError("RETRY_CONFLICT");
  return view.parse(row.payload);
}

export async function rememberStockOperation<T>(
  tx: DbTx,
  scope: Scope,
  operation: {
    transferId: string | null;
    requestId: string;
    requestHash: string;
    kind: string;
    reason: string;
    outMovementId?: string;
    inMovementId?: string;
    reversesMovementId?: string;
  },
  result: T,
) {
  const { reason, ...receipt } = operation;
  const event = await tx.inventoryStockTransferEvent.create({
    data: {
      ...ids(scope),
      ...receipt,
      payload: json(result),
      createdBy: scope.userId,
    },
    select: { id: true },
  });
  await audit(
    tx,
    scope,
    "inventory.stock-operation." + operation.kind,
    event.id,
    {
      transferId: operation.transferId,
      reason,
      result,
    },
  );
  return result;
}

export async function appendStockOperation(
  tx: DbTx,
  scope: Scope,
  position: OperationPosition,
  input: {
    requestId: string;
    kind: "transfer_out" | "transfer_in" | "transfer_return" | "correction";
    delta: number;
    reason: string;
    trace: OperationTrace | null;
    newTrace?: true;
    reversesMovementId?: string;
  },
) {
  const {
    requestId,
    delta,
    kind,
    reason,
    trace,
    newTrace,
    reversesMovementId,
  } = input;
  const externalKey =
    kind === "correction" && reversesMovementId
      ? stockCorrectionReversalKey(reversesMovementId)
      : trackingMovementPrefix + kind + ":" + requestId;
  if (kind === "transfer_out" && -delta > await stockWithdrawalCapacity(tx, scope, position.id, trace?.id))
    stockOperationError("STOCK_UNAVAILABLE");
  const movement = await appendPhysicalStockMovement(
    tx,
    scope,
    position,
    {
      externalKey,
      kind,
      delta,
      reason,
      requestHash: hash({
        itemId: position.id,
        requestId,
        kind,
        delta,
        traceId: trace?.id,
        reversesMovementId,
      }),
    },
    "inventory.stock.moved",
    trace ? true : undefined,
  );
  if (!trace) return { movementId: movement.id, traceId: null };

  let traceId = trace.id;
  const tenant = stockTenant(scope);
  if (newTrace) {
    const row = await tx.inventoryStockTrace.create({
      data: {
        ...ids(scope),
        articleId: position.articleId,
        itemId: position.id,
        lotId: trace.lotId,
        serial: trace.serial,
        sourceTraceId: trace.serial ? (trace.sourceTraceId ?? trace.id) : null,
        receivedAt: trace.receivedAt,
        receiptMovementId: movement.id,
        onHand: delta,
      },
      select: { id: true },
    });
    traceId = row.id;
  } else {
    await tx.inventoryStockTrace.update({
      where: { ...tenant, id: traceId, itemId: position.id },
      data: { onHand: { increment: delta } },
    });
  }
  await tx.inventoryStockTraceMovement.create({
    data: {
      ...tenant,
      itemId: position.id,
      traceId,
      movementId: movement.id,
      delta,
      reversesMovementId,
    },
  });
  return { movementId: movement.id, traceId };
}
