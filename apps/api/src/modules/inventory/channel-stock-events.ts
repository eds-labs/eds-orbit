import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  commerceStockAllocationView, commerceStockConsumption, commerceStockDetail, commerceStockPublication,
  commerceStockReceipt, commerceStockReconciliation, commerceStockReservationView,
} from "../../../../../packages/schemas/src/commerce-stock.ts";
import { audit, DomainError, hash } from "../../shared.ts";

const event = z.discriminatedUnion("kind", [
  commerceStockConsumption.extend({ kind: z.literal("consumption") }),
  commerceStockPublication.extend({ kind: z.literal("publication") }),
  commerceStockReconciliation.extend({ kind: z.literal("reconciliation") }),
]);
type Event = z.infer<typeof event>;
const slicesSchema = z.array(z.strictObject({ id: z.uuid(), articleId: z.uuid(), quantity: z.int().positive() }));
type Slice = z.infer<typeof slicesSchema>[number];
const tenant = ({ workspaceId, projectId }: Scope) => ({ workspaceId, projectId });

async function distributeQuantity(tx: DbTx, scope: Scope, allocationId: string, units: number, quantity: number, field: "consumedQuantity" | "releasedQuantity") {
  const lines = await tx.$queryRaw<{
    id: string; articleId: string; quantity: number; consumedQuantity: number; releasedQuantity: number;
  }[]>`
    SELECT line.id, stock."articleId", line.quantity, line."consumedQuantity", line."releasedQuantity"
    FROM "InventoryChannelAllocationLine" line
    JOIN "FinanceStockItem" stock ON (stock."workspaceId", stock."projectId", stock.id)
      = (line."workspaceId", line."projectId", line."itemId")
    WHERE (line."workspaceId", line."projectId", line."allocationId") = (${scope.workspaceId}::uuid, ${scope.projectId}::uuid, ${allocationId}::uuid)
    ORDER BY stock."articleId", line."itemId", line."traceId", line.id
  `;
  if (!lines.length) throw new DomainError("STOCK_UNAVAILABLE", 409);
  const components = new Map<string, typeof lines>();
  for (const line of lines) {
    const group = components.get(line.articleId) ?? [];
    group.push(line);
    components.set(line.articleId, group);
  }
  const moved: Slice[] = [];
  for (const group of components.values()) {
    const componentUnits = group.reduce((sum, line) => sum + line.quantity, 0) / quantity;
    let pending = componentUnits * units;
    if (!Number.isSafeInteger(componentUnits) || !Number.isSafeInteger(pending))
      throw new DomainError("STOCK_UNAVAILABLE", 409);
    for (const line of group) {
      const take = Math.min(pending, line.quantity - line.consumedQuantity - line.releasedQuantity);
      if (!take) continue;
      await tx.inventoryChannelAllocationLine.update({ where: { id: line.id }, data: { [field]: { increment: take } } });
      moved.push({ id: line.id, articleId: line.articleId, quantity: take });
      pending -= take;
      if (!pending) break;
    }
    if (pending) throw new DomainError("STOCK_UNAVAILABLE", 409);
  }
  return moved;
}

async function cancelConsumedSlices(tx: DbTx, scope: Scope, channelId: string, input: z.infer<typeof commerceStockConsumption>) {
  const where = { ...tenant(scope), channelId, allocationId: input.allocationId, kind: "consumption" };
  const prior = await tx.inventoryChannelStockReceipt.findFirst({ where: { ...where, requestRef: input.cancelOfRef } });
  const evidenceSchema = z.object({ externalOrderId: z.string(), externalLineId: z.string(), quantity: z.int().positive(), cancelOfRef: z.string().optional(), slices: slicesSchema });
  if (prior && await tx.inventoryChannelHandoff.findFirst({ where: { ...tenant(scope), receiptId: prior.id } }))
    throw new DomainError("COMMERCE_ORDER_NATIVE_RESERVATION_CHANGED", 409);
  const original = evidenceSchema.safeParse(prior?.evidence);
  if (!original.success || original.data.cancelOfRef || original.data.externalOrderId !== input.externalOrderId ||
    original.data.externalLineId !== input.externalLineId) throw new DomainError("NOT_FOUND", 404);
  const previous = await tx.$queryRaw<{ evidence: unknown }[]>`
    SELECT evidence FROM "InventoryChannelStockReceipt"
    WHERE ("workspaceId", "projectId", "allocationId") = (${scope.workspaceId}::uuid, ${scope.projectId}::uuid, ${input.allocationId}::uuid)
      AND kind = 'consumption' AND evidence->>'cancelOfRef' = ${input.cancelOfRef ?? ""}
  `;
  const reversals = previous.map(row => evidenceSchema.parse(row.evidence));
  const already = reversals.reduce((total, row) => total + row.quantity, 0);
  if (already + input.quantity > original.data.quantity) throw new DomainError("STOCK_UNAVAILABLE", 409);
  const byLine = new Map<string, number>();
  for (const reversal of reversals) for (const slice of reversal.slices)
    byLine.set(slice.id, (byLine.get(slice.id) ?? 0) + slice.quantity);
  const groups = new Map<string, Slice[]>();
  for (const slice of original.data.slices) {
    const group = groups.get(slice.articleId) ?? [];
    group.push(slice);
    groups.set(slice.articleId, group);
  }
  const reversed: Slice[] = [];
  for (const group of groups.values()) {
    let pending = group.reduce((sum, slice) => sum + slice.quantity, 0) / original.data.quantity * input.quantity;
    for (const slice of group) {
      const take = Math.min(pending, slice.quantity - (byLine.get(slice.id) ?? 0));
      if (!take) continue;
      await tx.inventoryChannelAllocationLine.update({ where: { id: slice.id }, data: { consumedQuantity: { decrement: take } } });
      reversed.push({ ...slice, quantity: take });
      pending -= take;
    }
    if (pending) throw new DomainError("STOCK_UNAVAILABLE", 409);
  }
  return reversed;
}

/** A channel-specific grant must be validated by the caller inside the project write transaction. */
export async function postChannelStockEvent(tx: DbTx, scope: Scope, channelId: string, raw: Event) {
  const input = event.parse(raw);
  const where = { ...tenant(scope), channelId, kind: input.kind, requestRef: input.requestRef };
  const requestHash = hash(input);
  const existing = await tx.inventoryChannelStockReceipt.findFirst({ where });
  if (existing) {
    if (existing.requestHash !== requestHash) throw new DomainError("RETRY_CONFLICT", 409);
    return { receipt: commerceStockReceipt.parse(existing.result), replayed: true };
  }
  const row = await tx.inventoryChannelAllocation.findFirst({ where: { ...tenant(scope), channelId, id: input.allocationId } });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (row.revision !== input.expectedRevision) throw new DomainError("STALE_VERSION", 409);
  const balance = row.quantity - row.consumedQuantity - row.releasedQuantity;
  const revision = { increment: 1 };
  let evidence: import("../../../../../packages/db/src/index.ts").Prisma.InputJsonObject = {};
  let changes: Parameters<DbTx["inventoryChannelAllocation"]["update"]>[0]["data"];
  if (input.kind === "consumption") {
    const occurred = new Date(input.occurredAt);
    if (input.sequence !== row.consumptionSequence + 1) throw new DomainError("COMMERCE_STOCK_SEQUENCE_GAP", 409);
    if (input.unitCode !== row.unitCode || (!input.cancelOfRef && (input.quantity > balance ||
      (row.validFrom && (occurred < row.validFrom || occurred >= row.validUntil!)))))
      throw new DomainError("STOCK_UNAVAILABLE", 409);
    const slices = input.cancelOfRef
      ? await cancelConsumedSlices(tx, scope, channelId, input)
      : await distributeQuantity(tx, scope, row.id, input.quantity, row.quantity, "consumedQuantity");
    evidence = { externalOrderId: input.externalOrderId, externalLineId: input.externalLineId, quantity: input.quantity, slices,
      ...(input.cancelOfRef && { cancelOfRef: input.cancelOfRef }) };
    changes = { revision, consumedQuantity: { increment: input.cancelOfRef ? -input.quantity : input.quantity },
      consumptionSequence: input.sequence, ...(input.cancelOfRef && { pendingReconciliation: true }) };
  } else if (input.kind === "publication") {
    if (input.sequence <= row.publicationSequence || (row.validUntil && input.appliedQuantity > 0) ||
      (input.closedThroughConsumptionSequence != null && input.closedThroughConsumptionSequence < row.consumptionSequence))
      throw new DomainError("STALE_VERSION", 409);
    evidence = { platformRevision: input.platformRevision, sequence: input.sequence,
      appliedQuantity: input.appliedQuantity, closedThroughConsumptionSequence: input.closedThroughConsumptionSequence ?? null };
    changes = { revision, publicationSequence: input.sequence, observedQuantity: input.appliedQuantity,
      publicationClosedThrough: input.closedThroughConsumptionSequence ?? null,
      pendingReconciliation: row.pendingReconciliation || input.appliedQuantity > balance };
  } else {
    if (row.validUntil && row.validUntil.getTime() > Date.now()) throw new DomainError("COMMERCE_STOCK_BUDGET_ACTIVE", 409);
    if (input.publicationSequence !== row.publicationSequence || row.observedQuantity == null ||
      row.observedQuantity > balance || row.publicationClosedThrough !== row.consumptionSequence ||
      input.closedThroughConsumptionSequence !== row.consumptionSequence)
      throw new DomainError("COMMERCE_STOCK_RECONCILIATION_REQUIRED", 409);
    const release = balance - row.observedQuantity;
    await distributeQuantity(tx, scope, row.id, release, row.quantity, "releasedQuantity");
    changes = { revision, releasedQuantity: { increment: release }, publicationClosedThrough: null, pendingReconciliation: false };
  }
  const saved = await tx.inventoryChannelAllocation.update({ where: { id: row.id }, data: changes });
  const identity = ids(scope);
  const result = commerceStockReceipt.parse({
    id: identity.id, allocationId: row.id, kind: input.kind, revision: saved.revision,
    consumedQuantity: saved.consumedQuantity, releasedQuantity: saved.releasedQuantity, observedQuantity: saved.observedQuantity,
  });
  await tx.inventoryChannelStockReceipt.create({
    data: { ...identity, ...where, allocationId: row.id, requestHash, result, evidence },
  });
  await audit(tx, scope, `inventory.channel-stock.${input.kind}`, row.id, {
    channelId, receiptId: identity.id, revision: saved.revision,
    ...(input.kind === "consumption" && { externalOrderId: input.externalOrderId, externalLineId: input.externalLineId, sequence: input.sequence }),
    ...(input.kind === "publication" && { platformRevision: input.platformRevision, sequence: input.sequence }),
  });
  return { receipt: result, replayed: false };
}

export function stockReservationView(receipt: { evidence: unknown; result: unknown; nativeBound?: boolean }) {
  const reference = commerceStockReservationView.pick({
    externalOrderId: true, externalLineId: true, quantity: true, cancelOfRef: true,
  }).strip().parse(receipt.evidence);
  return commerceStockReservationView.parse({
    ...commerceStockReceipt.parse(receipt.result), ...reference,
    handoffStatus: receipt.nativeBound ? "native_bound" : "awaiting_native_handoff",
  });
}

/** Read the most recent reservations and allocations after the caller validates both module permissions. */
export async function readChannelStockDetails(tx: DbTx, scope: Scope, channelId: string, listingId: string) {
  const where = { ...tenant(scope), channelId, listingId };
  const rows = await tx.inventoryChannelAllocation.findMany({
    where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20,
  });
  const receipts = await tx.$queryRaw<{ result: unknown; evidence: unknown; nativeBound: boolean }[]>`
    SELECT receipt.result, receipt.evidence, handoff."receiptId" IS NOT NULL AS "nativeBound"
    FROM "InventoryChannelStockReceipt" receipt
    JOIN "InventoryChannelAllocation" allocation
      ON (allocation."workspaceId", allocation."projectId", allocation.id)
        = (receipt."workspaceId", receipt."projectId", receipt."allocationId")
    LEFT JOIN "InventoryChannelHandoff" handoff
      ON (handoff."workspaceId", handoff."projectId", handoff."receiptId") = (receipt."workspaceId", receipt."projectId", receipt.id)
    WHERE (receipt."workspaceId", receipt."projectId", receipt."channelId", allocation."listingId") =
      (${scope.workspaceId}::uuid, ${scope.projectId}::uuid, ${channelId}::uuid, ${listingId}::uuid)
      AND receipt.kind = 'consumption'
    ORDER BY receipt."createdAt" DESC, receipt.id DESC LIMIT 20
  `;
  return commerceStockDetail.parse({
    allocations: rows.map(stockAllocationView),
    reservations: receipts.map(stockReservationView),
  });
}

export function stockAllocationView(row: Awaited<ReturnType<DbTx["inventoryChannelAllocation"]["findFirstOrThrow"]>>) {
  return commerceStockAllocationView.parse({
    id: row.id, listingId: row.listingId, unitCode: row.unitCode, revision: row.revision, quantity: row.quantity,
    consumedQuantity: row.consumedQuantity, releasedQuantity: row.releasedQuantity, observedQuantity: row.observedQuantity,
    validFrom: row.validFrom?.toISOString() ?? null, validUntil: row.validUntil?.toISOString() ?? null,
    pendingReconciliation: row.pendingReconciliation,
  });
}
