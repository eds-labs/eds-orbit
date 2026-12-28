import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { ids, json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  countSession, countSummary, type CountActionInput, type CreateCountInput,
  type ObserveCountInput, type ReassignCountInput,
} from "../../../../../packages/schemas/src/inventory-counts.ts";
import { moduleMembers } from "../../platform/tenancy/module-members.ts";
import { audit, hash } from "../../shared.ts";
import { projectDay } from "./article-master.ts";
import { channelStockEnabled } from "./channel-stock.ts";
import { countLineSnapshots, countPosition } from "./inventory-count-context.ts";
import { appendStockOperation, assertOperationBalance, exactOperationTrace, operationPosition, rememberStockOperation } from "./stock-operation-support.ts";
import { stockOperationError, stockTenant } from "./stock-transit-guard.ts";
import { readTrackingPolicy } from "./tracking-policy.ts";

type Session = Awaited<ReturnType<DbTx["inventoryCountSession"]["findFirstOrThrow"]>>;
type Line = Awaited<ReturnType<DbTx["inventoryCountLine"]["findFirstOrThrow"]>>;
type Action = "start" | "observe" | "recount" | "reassign" | "approve";
type Command = CountActionInput | ObserveCountInput | ReassignCountInput;

function summary(row: Session) {
  return countSummary.parse({
    ...row, scheduledOn: row.scheduledOn.toISOString().slice(0, 10),
    countedAsOf: row.countedAsOf?.toISOString() ?? null, createdAt: row.createdAt.toISOString(),
  });
}

function lineView(row: Line, blind: boolean) {
  return {
    ...row, expectedOnHand: blind ? null : row.expectedOnHand,
    expectedInspectionOnHand: blind ? null : row.expectedInspectionOnHand,
  };
}

async function currentSession(tx: DbTx, scope: Scope, id: string) {
  const row = await tx.inventoryCountSession.findFirst({ where: { ...stockTenant(scope), id } });
  if (!row) stockOperationError("NOT_FOUND", 404);
  return row;
}

export async function readCount(tx: DbTx, scope: Scope, id: string) {
  const row = await currentSession(tx, scope, id);
  const where = { ...stockTenant(scope), sessionId: id };
  const blind = row.blind && row.status === "counting";
  const [lines, events] = await Promise.all([
    tx.inventoryCountLine.findMany({
      where: { ...where, ...(row.status === "closed" ? {} : { round: row.round }) },
      orderBy: [{ round: "asc" }, { location: "asc" }, { itemId: "asc" }, { traceId: "asc" }, { id: "asc" }],
    }),
    tx.inventoryCountEvent.findMany({
      where, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { action: true, actorId: true, createdAt: true, payload: true },
    }),
  ]);
  return countSession.parse({
    ...summary(row),
    lines: lines.filter(({ round }) => round === row.round).map((line) => lineView(line, blind)),
    history: events.sort((first, second) =>
      (first.payload as { version: number }).version - (second.payload as { version: number }).version,
    ).map(({ action, actorId, createdAt, payload }) => {
      const metadata = payload as { reason: string; round: number };
      return {
        action, actorId, at: createdAt.toISOString(), reason: metadata.reason, round: metadata.round,
        ...(row.status === "closed" && action === "observe" && {
          lines: lines.filter(({ round }) => round === metadata.round).map((line) => lineView(line, false)),
        }),
      };
    }),
  });
}

export async function listCounts(
  tx: DbTx, scope: Scope, filters: { warehouseId?: string; articleId?: string; cursor?: string },
) {
  const tenant = stockTenant(scope);
  const { warehouseId, articleId, cursor } = filters;
  const items = articleId ? await tx.financeStockItem.findMany({
    where: { ...tenant, articleId }, select: { id: true },
  }) : null;
  const where = {
    ...tenant, warehouseId,
    ...(items && { itemIds: { hasSome: items.map(({ id }) => id) } }),
  };
  const anchor = cursor ? await tx.inventoryCountSession.findFirst({
    where: { ...where, id: cursor }, select: { createdAt: true, id: true },
  }) : null;
  if (cursor && !anchor) stockOperationError("NOT_FOUND", 404);
  const rows = await tx.inventoryCountSession.findMany({
    where: { ...where, ...(anchor && { OR: [
      { createdAt: { lt: anchor.createdAt } },
      { createdAt: anchor.createdAt, id: { lt: anchor.id } },
    ] }) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 26,
  });
  const page = rows.slice(0, 25);
  return { items: page.map(summary), nextCursor: rows.length > 25 ? page.at(-1)!.id : null };
}

export async function listCountAssignees(scope: Scope) {
  return (await moduleMembers(scope, "inventory")).filter(({ role }) => role === "owner" || role === "editor");
}

async function validateAssignee(scope: Scope, id: string) {
  if (!(await listCountAssignees(scope)).some(({ userId }) => userId === id))
    stockOperationError("COUNT_ASSIGNEE_UNAVAILABLE", 404);
}

async function previousResult(tx: DbTx, scope: Scope, requestId: string, requestHash: string) {
  const event = await tx.inventoryCountEvent.findFirst({
    where: { ...stockTenant(scope), requestId },
    select: { requestHash: true, payload: true, action: true, actorId: true, createdAt: true },
  });
  if (!event) return null;
  if (event.requestHash !== requestHash) stockOperationError("RETRY_CONFLICT");
  const { receipt, reason, round } = event.payload as { receipt: unknown; reason: string; round: number };
  const saved = countSession.parse(receipt);
  return countSession.parse({
    ...saved, history: [...saved.history, {
      action: event.action, actorId: event.actorId, at: event.createdAt.toISOString(), reason, round,
    }],
  });
}

async function recordCountEvent(
  tx: DbTx, scope: Scope, row: Session, action: Action | "create",
  input: { requestId: string; reason: string }, requestHash: string,
) {
  const { requestId, reason } = input;
  const payload = { reason, round: row.round, version: row.version };
  const receipt = await readCount(tx, scope, row.id);
  const event = await tx.inventoryCountEvent.create({
    data: {
      ...ids(scope), sessionId: row.id, requestId, requestHash, action,
      actorId: scope.userId, payload: json({ ...payload, receipt }),
    },
    select: { createdAt: true },
  });
  await audit(tx, scope, "inventory.count." + action, row.id, payload);
  // A replay reconstructs this final entry from the immutable event just as the first response does.
  return {
    ...receipt,
    history: [...receipt.history, { action, actorId: scope.userId, at: event.createdAt.toISOString(), ...payload }],
  };
}

export async function createCountSession(tx: DbTx, scope: Scope, input: CreateCountInput) {
  const itemIds = [...input.itemIds].sort();
  const requestHash = hash({ actor: scope.userId, action: "create", input: { ...input, itemIds } });
  const prior = await previousResult(tx, scope, input.requestId, requestHash);
  if (prior) return prior;
  const assigneeId = input.assigneeId ?? scope.userId;
  await validateAssignee(scope, assigneeId);
  for (const id of itemIds) await countPosition(tx, scope, id, input.warehouseId);
  const row = await tx.inventoryCountSession.create({
    data: {
      ...ids(scope), warehouseId: input.warehouseId, itemIds, kind: input.kind,
      scheduledOn: new Date(input.scheduledOn), frequencyDays: input.frequencyDays,
      blind: input.blind, assigneeId, createdBy: scope.userId, reason: input.reason,
    },
  });
  return recordCountEvent(tx, scope, row, "create", input, requestHash);
}

async function approveLines(tx: DbTx, scope: Scope, row: Session, reason: string) {
  const where = { ...stockTenant(scope), sessionId: row.id, round: row.round };
  const lines = await tx.inventoryCountLine.findMany({ where, orderBy: [{ itemId: "asc" }, { expectedOnHand: "desc" }, { id: "asc" }] });
  const observed = new Map<string, { quantity: number; minimum: number; version: number }>();
  const conflicts: Array<{ itemId: string; traceId: string | null; observedQuantity: number; minimumQuantity: number; positionVersion: number }> = [];
  const retainFindings = channelStockEnabled();
  // Validate all versions before the first movement increments a position version.
  for (const line of lines) {
    const item = await countPosition(tx, scope, line.itemId, row.warehouseId);
    if (item.version !== line.positionVersion) stockOperationError("COUNT_MOVEMENT_CONFLICT");
    if (line.observedOnHand === null || line.observedInspectionOnHand === null)
      stockOperationError("COUNT_OBSERVATIONS_REQUIRED");
    if (line.observedInspectionOnHand !== line.expectedInspectionOnHand)
      stockOperationError("COUNT_INSPECTION_REQUIRES_DISPOSITION");
    if (!retainFindings) continue;
    const subtotal = observed.get(item.id) ?? { quantity: 0, minimum: item.reserved + item.blocked, version: item.version };
    subtotal.quantity += line.observedOnHand;
    observed.set(item.id, subtotal);
    if (line.traceId) {
      const trace = await exactOperationTrace(tx, scope, item.id, line.traceId);
      if (line.observedOnHand < trace.reserved) conflicts.push({
        itemId: item.id, traceId: trace.id, observedQuantity: line.observedOnHand,
        minimumQuantity: trace.reserved, positionVersion: item.version,
      });
    }
  }
  for (const [itemId, subtotal] of observed)
    if (subtotal.quantity < subtotal.minimum) conflicts.push({
      itemId, traceId: null, observedQuantity: subtotal.quantity,
      minimumQuantity: subtotal.minimum, positionVersion: subtotal.version,
    });
  if (conflicts.length) {
    const saved = await tx.inventoryCountConflict.createMany({
      data: conflicts.map(conflict => ({ ...ids(scope), ...conflict, sessionId: row.id, round: row.round })),
      skipDuplicates: true,
    });
    if (saved.count) await audit(tx, scope, "inventory.count.stock-conflict", row.id, { count: saved.count, round: row.round });
    return false;
  }

  // Reductions are applied after increases within each position so the
  // native aggregate reservation bound is kept throughout the transaction.
  const changed = lines.filter((line) => line.observedOnHand !== line.expectedOnHand);
  changed.sort((a, b) => (b.observedOnHand! - b.expectedOnHand) - (a.observedOnHand! - a.expectedOnHand));
  for (const line of changed) {
    const { item } = await operationPosition(tx, scope, line.itemId);
    const delta = line.observedOnHand! - line.expectedOnHand;
    const policy = await readTrackingPolicy(tx, scope, item.articleId);
    const trace = line.traceId ? await exactOperationTrace(tx, scope, item.id, line.traceId) : null;
    if ((policy.mode !== "none") !== Boolean(trace))
      stockOperationError("COUNT_TRACE_IDENTITY_REQUIRED");
    if (trace && (trace.onHand !== line.expectedOnHand || trace.inspectionOnHand !== line.expectedInspectionOnHand))
      stockOperationError("COUNT_MOVEMENT_CONFLICT");
    if (trace && (line.observedOnHand! < trace.reserved || (trace.serial && delta > 0)))
      stockOperationError("STOCK_UNAVAILABLE");
    assertOperationBalance(item, delta);
    const { movementId, traceId } = await appendStockOperation(tx, scope, item, {
      requestId: randomUUID(), kind: "correction", delta, reason, trace,
    });
    await rememberStockOperation(tx, scope, {
      transferId: null, requestId: randomUUID(), requestHash: hash({ countId: row.id, lineId: line.id }),
      kind: "correction", reason,
      ...(delta < 0 ? { outMovementId: movementId } : { inMovementId: movementId }),
    }, { movementId, traceIds: traceId ? [traceId] : [], resultQuantity: item.onHand + delta });
    await tx.inventoryCountLine.update({ where: { id: line.id }, data: { movementId } });
  }
  await tx.inventoryCountConflict.updateMany({
    where: { ...stockTenant(scope), sessionId: row.id, resolvedAt: null, round: { lt: row.round } },
    data: { resolvedAt: new Date() },
  });
  return true;
}

export async function advanceCount(
  tx: DbTx, scope: Scope, id: string, action: Action, input: Command,
) {
  const requestHash = hash({ actor: scope.userId, id, action, input });
  const prior = await previousResult(tx, scope, input.requestId, requestHash);
  if (prior) return prior;
  const row = await currentSession(tx, scope, id);
  if (row.version !== input.version) stockOperationError("STALE_VERSION");
  if (row.status === "closed") stockOperationError("COUNT_STATE_INVALID");
  const counter = row.assigneeId === scope.userId;
  let next: Session;
  const where = { id, version: row.version };
  const version = { increment: 1 };

  if (action === "start" || action === "recount") {
    if (!counter && scope.role !== "owner") stockOperationError("FORBIDDEN", 403);
    if (action === "start" && (row.status !== "planned" || row.scheduledOn.toISOString().slice(0, 10) > await projectDay(tx, scope)))
      stockOperationError("COUNT_STATE_INVALID");
    if (action === "recount" && row.status !== "review") stockOperationError("COUNT_STATE_INVALID");
    const round = row.round + 1;
    const snapshots = await countLineSnapshots(tx, scope, { ...row, round });
    next = await tx.inventoryCountSession.update({
      where, data: { version, round, countedAsOf: new Date(), status: "counting" },
    });
    await tx.inventoryCountLine.createMany({ data: snapshots });
  } else if (action === "observe" && "lines" in input) {
    if (!counter) stockOperationError("FORBIDDEN", 403);
    if (row.status !== "counting") stockOperationError("COUNT_STATE_INVALID");
    const lines = await tx.inventoryCountLine.findMany({
      where: { ...stockTenant(scope), sessionId: id, round: row.round }, select: { id: true },
    });
    const enrolled = new Set(lines.map(({ id }) => id));
    if (lines.length !== input.lines.length || input.lines.some(({ id }) => !enrolled.has(id)))
      stockOperationError("COUNT_OBSERVATIONS_REQUIRED", 422);
    for (const observation of input.lines)
      await tx.inventoryCountLine.update({
        where: { id: observation.id },
        data: { observedOnHand: observation.onHand, observedInspectionOnHand: observation.inspectionOnHand },
      });
    next = await tx.inventoryCountSession.update({ where, data: { version, status: "review" } });
  } else if (action === "reassign" && "assigneeId" in input) {
    if (!counter && scope.role !== "owner" && row.createdBy !== scope.userId) stockOperationError("FORBIDDEN", 403);
    await validateAssignee(scope, input.assigneeId);
    next = await tx.inventoryCountSession.update({ where, data: { version, assigneeId: input.assigneeId } });
  } else if (action === "approve") {
    if (scope.role !== "owner") stockOperationError("FORBIDDEN", 403);
    if (row.status !== "review") stockOperationError("COUNT_STATE_INVALID");
    if (!await approveLines(tx, scope, row, input.reason)) return null;
    next = await tx.inventoryCountSession.update({ where, data: { version, status: "closed" } });
  } else {
    return stockOperationError("COUNT_STATE_INVALID");
  }
  return recordCountEvent(tx, scope, next, action, input, requestHash);
}
