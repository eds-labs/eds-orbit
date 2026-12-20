import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  stockTransfer,
  stockTransferResult,
  type StockTransferAction,
  type StockTransferCommit,
  type StockTransferInput,
  type StockTransferQuantityAction,
} from "../../../../../packages/schemas/src/inventory-stock-operations.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import { DomainError, hash } from "../../shared.ts";
import {
  appendStockOperation,
  assertOperationBalance,
  exactOperationTrace,
  oldStockOperation,
  operationPosition,
  rememberStockOperation,
} from "./stock-operation-support.ts";
import { readTrackingPolicy } from "./tracking-policy.ts";
import {
  activeTransitStatuses,
  stockOperationError,
  stockTenant,
} from "./stock-transit-guard.ts";
import { stockTransitQuantity } from "./stock-transit-quantity.ts";

const pageSize = 25;
type Row = Awaited<
  ReturnType<DbTx["inventoryStockTransfer"]["findFirstOrThrow"]>
>;
const view = (row: Row) =>
  stockTransfer.parse({
    ...row,
    createdAt: row.createdAt.toISOString(),
  });

export async function listStockTransfers(
  tx: DbTx,
  scope: Scope,
  { articleId, cursor }: { articleId?: string; cursor?: string },
) {
  const where = { ...stockTenant(scope), ...(articleId && { articleId }) };
  const pageAfter =
    cursor &&
    (await tx.inventoryStockTransfer.findFirst({
      where: { ...where, id: cursor },
      select: { id: true, createdAt: true },
    }));
  if (cursor && !pageAfter) stockOperationError("NOT_FOUND", 404);
  const items = await tx.inventoryStockTransfer.findMany({
    where: {
      ...where,
      ...(pageAfter && {
        OR: [
          { createdAt: { lt: pageAfter.createdAt } },
          { createdAt: pageAfter.createdAt, id: { lt: pageAfter.id } },
        ],
      }),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: pageSize + 1,
  });
  const page = items.slice(0, pageSize);
  return {
    items: page.map(view),
    nextCursor: items.length > pageSize ? page.at(-1)!.id : null,
    transitQuantity: articleId ? await stockTransitQuantity(tx, scope, articleId) : null,
  };
}

async function transferPlan(tx: DbTx, scope: Scope, input: StockTransferInput) {
  if (input.sourceItemId === input.destinationItemId)
    stockOperationError("STOCK_TRANSFER_SAME_POSITION", 422);
  const [source, destination] = await Promise.all([
    operationPosition(tx, scope, input.sourceItemId),
    operationPosition(tx, scope, input.destinationItemId),
  ]);
  if (source.item.articleId !== destination.item.articleId)
    stockOperationError("STOCK_TRANSFER_ARTICLE_MISMATCH", 422);
  const policy = await readTrackingPolicy(tx, scope, source.item.articleId);
  if ((policy.mode !== "none") !== Boolean(input.sourceTraceId))
    stockOperationError("STOCK_OPERATION_TRACE_REQUIRED", 422);
  if (policy.mode === "serial" && input.quantity !== 1)
    stockOperationError("TRACKING_SERIAL_QUANTITY_INVALID", 422);
  const trace = input.sourceTraceId
    ? await exactOperationTrace(tx, scope, source.item.id, input.sourceTraceId)
    : null;
  assertOperationBalance(source.item, -input.quantity);
  if (input.mode === "direct")
    assertOperationBalance(destination.item, input.quantity);
  const sourceAvailable = Math.min(
    source.item.onHand - source.item.reserved - source.item.blocked,
    trace ? trace.onHand - trace.reserved : Infinity,
  );
  if (sourceAvailable < input.quantity)
    stockOperationError("STOCK_UNAVAILABLE");
  return {
    source: source.item,
    destination: destination.item,
    trace,
    preview: {
      sourceAvailable,
      sourceVersion: source.item.version,
      destinationVersion: destination.item.version,
      previewToken: hash({
        scope,
        input,
        policy,
        sourceAvailable,
        sourceVersion: source.item.version,
        destinationVersion: destination.item.version,
        sourceBinVersion: source.bin.version,
        destinationBinVersion: destination.bin.version,
        sourceWarehouseVersion: source.warehouse.version,
        destinationWarehouseVersion: destination.warehouse.version,
        trace: trace && {
          id: trace.id,
          onHand: trace.onHand,
          reserved: trace.reserved,
        },
      }),
    },
  };
}

export async function previewStockTransfer(
  tx: DbTx,
  scope: Scope,
  input: StockTransferInput,
) {
  return (await transferPlan(tx, scope, input)).preview;
}

export async function createStockTransfer(
  tx: DbTx,
  scope: Scope,
  commit: StockTransferCommit,
) {
  const { requestId, previewToken, ...input } = commit;
  const kind = input.mode === "direct" ? "direct" : "create";
  const requestHash = hash({ kind, actorId: scope.userId, commit });
  const previous = await oldStockOperation(
    tx,
    scope,
    requestId,
    requestHash,
    stockTransferResult,
  );
  if (previous) return previous;

  const plan = await transferPlan(tx, scope, input).catch((error: unknown) => {
    if (error instanceof DomainError && error.status === 409)
      stockOperationError("STOCK_TRANSFER_PREVIEW_STALE");
    throw error;
  });
  if (plan.preview.previewToken !== previewToken)
    stockOperationError("STOCK_TRANSFER_PREVIEW_STALE");
  const direct = input.mode === "direct";
  const row = await tx.inventoryStockTransfer.create({
    data: {
      ...ids(scope),
      ...input,
      articleId: plan.source.articleId,
      createdBy: scope.userId,
      ...(direct && {
        dispatched: input.quantity,
        received: input.quantity,
        status: "received",
      }),
    },
  });
  const movements = [];
  if (direct) {
    movements.push(
      await appendStockOperation(tx, scope, plan.source, {
        requestId,
        reason: input.reason,
        kind: "transfer_out",
        delta: -input.quantity,
        trace: plan.trace,
      }),
    );
    movements.push(
      await appendStockOperation(tx, scope, plan.destination, {
        requestId,
        reason: input.reason,
        kind: "transfer_in",
        delta: input.quantity,
        trace: plan.trace,
        newTrace: true,
      }),
    );
  }
  return rememberStockOperation(
    tx,
    scope,
    {
      transferId: row.id,
      requestId,
      requestHash,
      kind,
      reason: input.reason,
      outMovementId: movements[0]?.movementId,
      inMovementId: movements[1]?.movementId,
    },
    operationResult(row, movements),
  );
}

function operationResult(
  row: Row,
  movements: Awaited<ReturnType<typeof appendStockOperation>>[],
) {
  return {
    transfer: view(row),
    movementIds: movements.map(({ movementId }) => movementId),
    traceIds: movements.flatMap(({ traceId }) => traceId ?? []),
  };
}

export async function advanceStockTransfer(
  tx: DbTx,
  scope: Scope,
  id: string,
  kind: "dispatch" | "receive" | "cancel" | "return",
  input: StockTransferAction | StockTransferQuantityAction,
) {
  const tenant = stockTenant(scope);
  const requestHash = hash({ id, kind, actorId: scope.userId, input });
  const previous = await oldStockOperation(
    tx,
    scope,
    input.requestId,
    requestHash,
    stockTransferResult,
  );
  if (previous) return previous;
  const row = await tx.inventoryStockTransfer.findFirst({
    where: { ...tenant, id },
  });
  if (!row) stockOperationError("NOT_FOUND", 404);
  if (row.version !== input.version) stockOperationError("STALE_VERSION");

  const movements = [];
  let { status, dispatched, received, returned } = row;
  if (kind === "dispatch" || kind === "cancel") {
    if (row.mode !== "transit" || status !== "draft")
      stockOperationError("STOCK_TRANSFER_STATE_INVALID");
    if (kind === "cancel") {
      status = "canceled";
    } else {
      const plan = await transferPlan(
        tx,
        scope,
        stockTransferInputFromRow(row),
      );
      movements.push(
        await appendStockOperation(tx, scope, plan.source, {
          requestId: input.requestId,
          reason: input.reason,
          kind: "transfer_out",
          delta: -row.quantity,
          trace: plan.trace,
        }),
      );
      status = "dispatched";
      dispatched = row.quantity;
    }
  } else {
    if (!activeTransitStatuses.includes(status))
      stockOperationError("STOCK_TRANSFER_STATE_INVALID");
    const quantity = "quantity" in input ? input.quantity : 0;
    const remaining = dispatched - received - returned;
    if (quantity < 1 || quantity > remaining)
      stockOperationError("STOCK_TRANSFER_QUANTITY_EXCEEDED");
    const isReturn = kind === "return";
    const target = await operationPosition(
      tx,
      scope,
      isReturn ? row.sourceItemId : row.destinationItemId,
    );
    assertOperationBalance(target.item, quantity);
    const trace = row.sourceTraceId
      ? await exactOperationTrace(
          tx,
          scope,
          row.sourceItemId,
          row.sourceTraceId,
        )
      : null;
    movements.push(
      await appendStockOperation(tx, scope, target.item, {
        requestId: input.requestId,
        reason: input.reason,
        kind: isReturn ? "transfer_return" : "transfer_in",
        delta: quantity,
        trace,
        ...(!isReturn && { newTrace: true }),
      }),
    );
    if (isReturn) returned += quantity;
    else received += quantity;
    status =
      quantity < remaining
        ? "partially_received"
        : returned > 0
          ? "returned"
          : "received";
  }
  const updated = await tx.inventoryStockTransfer.update({
    where: { ...tenant, id, version: row.version },
    data: { status, dispatched, received, returned, version: { increment: 1 } },
  });
  const movementId = movements[0]?.movementId;
  return rememberStockOperation(
    tx,
    scope,
    {
      transferId: id,
      requestId: input.requestId,
      requestHash,
      kind,
      reason: input.reason,
      ...(kind === "dispatch"
        ? { outMovementId: movementId }
        : { inMovementId: movementId }),
    },
    operationResult(updated, movements),
  );
}

function stockTransferInputFromRow(row: Row): StockTransferInput {
  return {
    mode: "transit",
    sourceItemId: row.sourceItemId,
    destinationItemId: row.destinationItemId,
    sourceTraceId: row.sourceTraceId ?? undefined,
    quantity: row.quantity,
    reason: row.reason,
  };
}
