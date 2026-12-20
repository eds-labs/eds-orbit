import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  stockCorrectionResult,
  type StockCorrectionCommit,
  type StockCorrectionInput,
} from "../../../../../packages/schemas/src/inventory-stock-operations.ts";
import { DomainError, hash } from "../../shared.ts";
import {
  appendStockOperation,
  assertOperationBalance,
  exactOperationTrace,
  oldStockOperation,
  operationPosition,
  rememberStockOperation,
  stockCorrectionReversalKey,
} from "./stock-operation-support.ts";
import {
  assertSerialStockVacant,
  stockOperationError,
  stockTenant,
} from "./stock-transit-guard.ts";
import { readTrackingPolicy } from "./tracking-policy.ts";

async function correctionPlan(
  tx: DbTx,
  scope: Scope,
  itemId: string,
  input: StockCorrectionInput,
) {
  const tenant = stockTenant(scope);
  const position = await operationPosition(tx, scope, itemId);
  assertOperationBalance(position.item, input.delta);
  const policy = await readTrackingPolicy(tx, scope, position.item.articleId);
  if ((policy.mode !== "none") !== Boolean(input.traceId))
    stockOperationError("STOCK_OPERATION_TRACE_REQUIRED", 422);
  if (policy.mode === "serial" && Math.abs(input.delta) !== 1)
    stockOperationError("TRACKING_SERIAL_QUANTITY_INVALID", 422);
  const trace = input.traceId
    ? await exactOperationTrace(tx, scope, itemId, input.traceId)
    : null;
  if (trace && trace.onHand + input.delta < trace.reserved)
    stockOperationError("STOCK_UNAVAILABLE");
  if (trace && input.delta > 0) {
    if (!input.reversesMovementId)
      stockOperationError("STOCK_CORRECTION_ORIGIN_REQUIRED", 422);
    if (trace.serial) await assertSerialStockVacant(tx, scope, trace.serial);
  }
  if (input.reversesMovementId) {
    const origin = await tx.financeStockMovement.findFirst({
      where: { ...tenant, id: input.reversesMovementId, itemId },
      select: { kind: true, delta: true },
    });
    if (!origin) stockOperationError("NOT_FOUND", 404);
    if (
      !["correction", "adjustment"].includes(origin.kind) ||
      origin.delta !== -input.delta
    )
      stockOperationError("STOCK_CORRECTION_ORIGIN_INVALID", 422);
    if (
      trace &&
      !(await tx.inventoryStockTraceMovement.findFirst({
        where: {
          ...tenant,
          itemId,
          traceId: trace.id,
          movementId: input.reversesMovementId,
          delta: origin.delta,
        },
        select: { traceId: true },
      }))
    )
      stockOperationError("STOCK_CORRECTION_ORIGIN_INVALID", 422);
    if (
      await tx.financeStockMovement.findFirst({
        where: {
          ...tenant,
          externalKey: stockCorrectionReversalKey(input.reversesMovementId),
        },
        select: { id: true },
      })
    )
      stockOperationError("STOCK_CORRECTION_ALREADY_REVERSED");
  }
  const { item } = position;
  return {
    item,
    trace,
    preview: {
      currentQuantity: item.onHand,
      resultQuantity: item.onHand + input.delta,
      version: item.version,
      previewToken: hash({
        scope,
        itemId,
        input,
        policy,
        version: item.version,
        binVersion: position.bin.version,
        warehouseVersion: position.warehouse.version,
        trace: trace && {
          id: trace.id,
          onHand: trace.onHand,
          reserved: trace.reserved,
        },
      }),
    },
  };
}

export async function previewStockCorrection(
  tx: DbTx,
  scope: Scope,
  itemId: string,
  input: StockCorrectionInput,
) {
  return (await correctionPlan(tx, scope, itemId, input)).preview;
}

export async function commitStockCorrection(
  tx: DbTx,
  scope: Scope,
  itemId: string,
  commit: StockCorrectionCommit,
) {
  const { requestId, previewToken, ...input } = commit;
  const kind = "correction";
  const requestHash = hash({ actorId: scope.userId, kind, itemId, commit });
  const previous = await oldStockOperation(
    tx,
    scope,
    requestId,
    requestHash,
    stockCorrectionResult,
  );
  if (previous) return previous;
  const plan = await correctionPlan(tx, scope, itemId, input).catch(
    (error: unknown) => {
      if (error instanceof DomainError && error.status === 409)
        stockOperationError("STOCK_CORRECTION_PREVIEW_STALE");
      throw error;
    },
  );
  if (previewToken !== plan.preview.previewToken)
    stockOperationError("STOCK_CORRECTION_PREVIEW_STALE");
  const { movementId, traceId } = await appendStockOperation(
    tx,
    scope,
    plan.item,
    {
      requestId,
      kind,
      delta: input.delta,
      reason: input.reason,
      trace: plan.trace,
      reversesMovementId: input.reversesMovementId,
    },
  );
  return rememberStockOperation(
    tx,
    scope,
    {
      transferId: null,
      requestId,
      requestHash,
      kind,
      reason: input.reason,
      reversesMovementId: input.reversesMovementId,
      ...(input.delta < 0
        ? { outMovementId: movementId }
        : { inMovementId: movementId }),
    },
    {
      movementId,
      traceIds: traceId ? [traceId] : [],
      resultQuantity: plan.preview.resultQuantity,
    },
  );
}
