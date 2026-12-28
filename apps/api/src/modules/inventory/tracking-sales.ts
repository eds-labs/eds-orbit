import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import {
  allocateTrackedStock,
  readTrackingPolicy,
  readTrackingSlices,
} from "./tracking-policy.ts";

type Policy = Awaited<ReturnType<typeof readTrackingPolicy>>;
type Slice = Awaited<ReturnType<typeof readTrackingSlices>>[number];

function unavailable(code = "STOCK_TRACE_RESERVATION_UNAVAILABLE"): never {
  throw new DomainError(code, 409);
}

function expiryOrder(a: Slice, b: Slice) {
  if (a.expiresOn === b.expiresOn) return 0;
  if (!a.expiresOn) return 1;
  if (!b.expiresOn) return -1;
  return a.expiresOn.localeCompare(b.expiresOn);
}

async function ownedStock(
  tx: DbTx,
  scope: Scope,
  stock: { itemId: string; ownerLineId: string },
  policy: Policy,
  quantity: number,
  delivery: boolean,
) {
  const allocations = new Map(
    (
      await tx.inventoryStockTraceReservation.findMany({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          ...stock,
        },
        select: { traceId: true, quantity: true },
      })
    ).map(({ traceId, quantity }) => [traceId, quantity]),
  );
  const slices = (await readTrackingSlices(tx, scope, stock.itemId))
    .filter(({ id }) => allocations.has(id))
    .sort(
      (a, b) =>
        (policy.rotation === "fefo" ? expiryOrder(a, b) : 0) ||
        a.receivedAt.getTime() - b.receivedAt.getTime() ||
        a.id.localeCompare(b.id),
    );
  // Release the last allocations first so reducing a target preserves the
  // earlier allocations. Expired allocations remain releasable.
  if (!delivery) slices.reverse();
  let remainder = quantity;
  const applied: (Slice & { quantity: number; owned: number })[] = [];
  for (const slice of slices) {
    if (!remainder) break;
    if (
      delivery &&
      (slice.expired || (policy.expiryRequired && !slice.expiresOn))
    )
      continue;
    const owned = allocations.get(slice.id)!;
    if (delivery && (owned > slice.reserved || owned > slice.onHand))
      unavailable("STOCK_TRACE_DELIVERY_UNAVAILABLE");
    const used = Math.min(owned, remainder);
    applied.push({ ...slice, quantity: used, owned });
    remainder -= used;
  }
  if (remainder)
    unavailable(delivery ? "STOCK_TRACE_DELIVERY_UNAVAILABLE" : undefined);
  return applied;
}

/** Preview the same owned slices that a reserved Sales delivery consumes. */
export function readTrackedSalesPick(
  tx: DbTx,
  scope: Scope,
  stock: { itemId: string; ownerLineId: string },
  policy: Policy,
  quantity: number,
) {
  return ownedStock(tx, scope, stock, policy, quantity, true);
}

/** Record the exact trace deltas against the existing native Sales journal entry. */
export async function applyTrackedSalesMovement(
  tx: DbTx,
  scope: Scope,
  policy: Policy,
  input: {
    itemId: string;
    movementId: string;
    ownerLineId?: string;
    kind: "reservation" | "delivery" | "cancellation";
    delta: number;
    reservedDelta: number;
    exactTraces?: { id: string; quantity: number }[];
  },
) {
  if (policy.mode === "none") {
    if (input.exactTraces?.length) unavailable("STOCK_TRACE_MOVEMENT_INVALID");
    return;
  }
  if (!input.delta && !input.reservedDelta) return;
  const { itemId, movementId, ownerLineId, reservedDelta } = input;
  if (!ownerLineId) unavailable("STOCK_TRACE_OWNER_REQUIRED");

  const reserve = input.kind === "reservation" && reservedDelta > 0;
  const delivery = input.kind === "delivery";
  const cancellation = input.kind === "cancellation" && reservedDelta < 0;
  if (
    (!reserve && !delivery && !cancellation) ||
    (delivery
      ? input.delta >= 0 || input.delta !== reservedDelta
      : input.delta !== 0)
  )
    unavailable("STOCK_TRACE_MOVEMENT_INVALID");

  const where = {
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
    itemId,
    ownerLineId,
  };
  const requested = input.exactTraces;
  if (requested) {
    const eligible = new Map((await readTrackingSlices(tx, scope, itemId))
      .filter(row => !policy.expiryRequired || row.expiresOn !== null).map(row => [row.id, row.available]));
    if (!reserve || new Set(requested.map(row => row.id)).size !== requested.length ||
        requested.reduce((total, row) => total + row.quantity, 0) !== reservedDelta ||
        requested.some(row => !Number.isSafeInteger(row.quantity) || row.quantity <= 0 ||
          row.quantity > (eligible.get(row.id) ?? 0)))
      unavailable("STOCK_TRACE_MOVEMENT_INVALID");
  }
  const slices = reserve
    ? (requested ?? await allocateTrackedStock(tx, scope, itemId, policy, reservedDelta))
      .map(({ id, quantity }) => ({ id, quantity, owned: 0 }))
    : await ownedStock(tx, scope, where, policy, -reservedDelta, delivery);
  for (const { id: traceId, quantity, owned } of slices) {
    const traceReservedDelta = reserve ? quantity : -quantity;
    const traceDelta = delivery ? -quantity : 0;
    await tx.inventoryStockTrace.update({
      where: {
        id: traceId,
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        itemId,
      },
      data: {
        reserved: { increment: traceReservedDelta },
        ...(delivery && { onHand: { increment: traceDelta } }),
      },
    });
    const reservation = {
      traceId_ownerLineId: { traceId, ownerLineId },
      ...where,
    };
    if (reserve) {
      await tx.inventoryStockTraceReservation.upsert({
        where: reservation,
        create: { ...where, traceId, quantity },
        update: { quantity: { increment: quantity } },
      });
    } else if (owned === quantity) {
      await tx.inventoryStockTraceReservation.delete({ where: reservation });
    } else {
      await tx.inventoryStockTraceReservation.update({
        where: reservation,
        data: { quantity: { decrement: quantity } },
      });
    }
    await tx.inventoryStockTraceMovement.create({
      data: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        itemId,
        traceId,
        movementId,
        reservedDelta: traceReservedDelta,
        delta: traceDelta,
        inspectionDelta: 0,
      },
    });
  }
}
