import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  addSalesQuantities,
  compareSalesQuantities,
  normalizeSalesQuantity,
  subtractSalesQuantities,
  type SalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesPickListPreviewView,
  salesPickLockCancelInput,
  type SalesPickListPreview,
  type SalesPickLockView,
} from "../../../../../packages/schemas/src/sales-pick-list.ts";
import { salesQuantityValue } from "../../../../../packages/schemas/src/sales-line.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  readSalesPickStock,
  reservationStockPositions,
} from "../inventory/contract.ts";
import { recordedDeliveryPositions } from "./delivery-sources.ts";
import { requireModule } from "./gate.ts";
import type { SaleDestination } from "./operations-context.ts";
import { READ, WRITE } from "./permissions.ts";

const lifecycle = z.strictObject({
  deliveredAtConfirmation: z.record(z.uuid(), salesQuantityValue),
});

const storedPick = salesPickListPreviewView.extend({
  lifecycle: lifecycle.optional(),
});

const cancellation = z.strictObject({
  kind: z.literal("cancellation"),
  confirmationId: z.uuid(),
});

type StoredPick = z.output<typeof storedPick>;
type SaleLine = { id: string; delivered: SalesQuantity };
type PickLine = { lineId: string; quantity: SalesQuantity };

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

export function storeSalesPickPlan(
  plan: SalesPickListPreview,
  lines: SaleLine[],
) {
  const picked = new Set(plan.lines.map(({ lineId }) => lineId));
  return json({
    ...plan,
    lifecycle: {
      deliveredAtConfirmation: Object.fromEntries(
        lines
          .filter(({ id }) => picked.has(id))
          .map(({ id, delivered }) => [id, delivered]),
      ),
    },
  });
}

export function readConfirmedPickPlan(payload: unknown): SalesPickListPreview {
  const { lifecycle: _progress, ...plan } = storedPick.parse(payload);
  return plan;
}

export function latestSalesPickConfirmation(
  tx: DbTx,
  scope: Scope,
  orderId: string,
) {
  return tx.salesPickConfirmation.findFirst({
    where: { ...tenant(scope), orderId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, payload: true, createdAt: true },
  });
}

type Confirmation = NonNullable<
  Awaited<ReturnType<typeof latestSalesPickConfirmation>>
>;

/** The project lock serializes writers, but transaction start time can predate
 * its predecessor. Keep the receipt chain ordered by actual append time. */
export function nextSalesPickCreatedAt(previous?: Date) {
  return new Date(Math.max(Date.now(), (previous?.getTime() ?? 0) + 1));
}

/** Historical confirmations predate the delivered counters saved with a pick.
 * Check the immutable native deliveries, including combined source orders. */
async function legacyPickDeliveries(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  createdAt: Date,
  selected: PickLine[],
) {
  const where = tenant(scope);
  const links = await tx.salesDeliverySource.findMany({
    where: { ...where, orderId },
    select: { deliveryId: true },
  });
  const deliveries = await tx.financeDelivery.findMany({
    where: {
      ...where,
      createdAt: { gte: createdAt },
      OR: [
        { orderId },
        { id: { in: links.map(({ deliveryId }) => deliveryId) } },
      ],
    },
    select: { orderId: true, lines: true },
  });
  const lineIds = new Set(selected.map(({ lineId }) => lineId));
  const delivered = new Map<string, SalesQuantity>();
  for (const delivery of deliveries) {
    for (const line of recordedDeliveryPositions.parse(delivery.lines)) {
      if (
        (line.orderId ?? delivery.orderId) !== orderId ||
        !lineIds.has(line.lineId)
      )
        continue;
      delivered.set(
        line.lineId,
        addSalesQuantities(delivered.get(line.lineId) ?? 0, line.quantity),
      );
    }
  }
  return delivered;
}

async function postedAgainstPick(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  row: Confirmation,
  pick: StoredPick,
) {
  const selected = pick.lines.map(({ lineId, quantity }) => ({
    lineId,
    quantity: normalizeSalesQuantity(quantity),
  }));
  const baseline = pick.lifecycle?.deliveredAtConfirmation;
  if (!baseline)
    return legacyPickDeliveries(tx, scope, orderId, row.createdAt, selected);
  const current = await tx.financeSaleLine.findMany({
    where: {
      ...tenant(scope),
      orderId,
      id: { in: selected.map(({ lineId }) => lineId) },
    },
    select: { id: true, delivered: true },
  });
  if (current.length !== selected.length)
    throw new DomainError("ORDER_PICK_RECORD_UNAVAILABLE", 409);
  return new Map(
    current.map(({ id, delivered }) => [
      id,
      subtractSalesQuantities(
        normalizeSalesQuantity(delivered.toString()),
        baseline[id] ?? 0,
      ),
    ]),
  );
}

async function activePick(tx: DbTx, scope: Scope, orderId: string) {
  const row = await latestSalesPickConfirmation(tx, scope, orderId);
  if (!row || cancellation.safeParse(row.payload).success) return null;
  const pick = storedPick.parse(row.payload);
  const posted = await postedAgainstPick(tx, scope, orderId, row, pick);
  const lines = pick.lines.flatMap(({ lineId, quantity }) => {
    const delivered = posted.get(lineId) ?? 0;
    return compareSalesQuantities(quantity, delivered) > 0
      ? [{ lineId, quantity: subtractSalesQuantities(quantity, delivered) }]
      : [];
  });
  if (!lines.length) return null;
  return { id: row.id, lines, pick, posted };
}

/** Internal order invariant. Never interpret missing Inventory permission as
 * proof that a Sales position is unencumbered. */
export async function activeOrderPickLock(
  tx: DbTx,
  scope: Scope,
  orderId: string,
) {
  const active = await activePick(tx, scope, orderId);
  return active ? { id: active.id, lines: active.lines } : null;
}

async function assertPickOrder(tx: DbTx, scope: Scope, orderId: string) {
  const exists = await tx.financeSaleOrder.findFirst({
    where: { ...tenant(scope), id: orderId },
    select: { id: true },
  });
  if (!exists) throw new DomainError("NOT_FOUND", 404);
}

export async function readActiveSalesPickLock(
  tx: DbTx,
  scope: Scope,
  orderId: string,
): Promise<SalesPickLockView> {
  await requireModule(tx, scope);
  authorize(scope, READ);
  await assertPickOrder(tx, scope, orderId);
  const active = await activeOrderPickLock(tx, scope, orderId);
  if (!active || !can(scope, WRITE)) return { active, canCancel: false };
  try {
    const { canWrite } = await reservationStockPositions(tx, scope, []);
    return { active, canCancel: canWrite };
  } catch (error) {
    if (
      !(error instanceof DomainError) ||
      ![403, 404, 409].includes(error.status)
    )
      throw error;
    return { active, canCancel: false };
  }
}

/** Cancel a confirmed selection without changing its immutable pick evidence
 * or touching Inventory. The version fence invalidates prior pick previews. */
export async function cancelSalesPickLock(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  raw: unknown,
): Promise<SalesPickLockView> {
  await requireModule(tx, scope);
  authorize(scope, WRITE);
  await assertPickOrder(tx, scope, orderId);
  await reservationStockPositions(tx, scope, [], true);
  const { confirmationId } = salesPickLockCancelInput.parse(raw);
  const where = tenant(scope);
  const progressToken = hash({ kind: "cancellation", confirmationId });
  const priorCancellation = await tx.salesPickConfirmation.findFirst({
    where: { ...where, orderId, progressToken },
    select: { id: true },
  });
  if (priorCancellation) return readActiveSalesPickLock(tx, scope, orderId);
  const row = await tx.salesPickConfirmation.findFirst({
    where: { ...where, id: confirmationId, orderId },
    select: { id: true, payload: true, createdAt: true, previewToken: true },
  });
  if (!row || !storedPick.safeParse(row.payload).success)
    throw new DomainError("NOT_FOUND", 404);
  const active = await activePick(tx, scope, orderId);
  if (active?.id !== confirmationId)
    throw new DomainError("ORDER_PICK_CANCELLATION_UNAVAILABLE", 409);
  const { count } = await tx.financeSaleOrder.updateMany({
    where: {
      ...where,
      id: orderId,
      status: "open",
      version: { lt: 2_147_483_647 },
    },
    data: { version: { increment: 1 } },
  });
  if (count !== 1)
    throw new DomainError("ORDER_PICK_CANCELLATION_UNAVAILABLE", 409);
  // The same append-only Sales journal stores confirmation and cancellation
  // receipts. A cancellation never changes its target's original evidence.
  await tx.salesPickConfirmation.create({
    data: {
      ...where,
      id: randomUUID(),
      orderId,
      requestId: randomUUID(),
      requestHash: hash({
        ...where,
        orderId,
        confirmationId,
        userId: scope.userId,
      }),
      previewToken: row.previewToken,
      progressToken,
      payload: json(
        cancellation.parse({ kind: "cancellation", confirmationId }),
      ),
      confirmedBy: scope.userId,
      createdAt: nextSalesPickCreatedAt(row.createdAt),
    },
  });
  await audit(tx, scope, "sales.pick-list.canceled", row.id, { orderId });
  return { active: null, canCancel: false };
}

export async function assertPickedQuantityRetained(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  bounds: PickLine[],
) {
  if (!bounds.length) return;
  const active = await activeOrderPickLock(tx, scope, orderId);
  if (!active) return;
  const remaining = new Map(
    bounds.map(({ lineId, quantity }) => [lineId, quantity]),
  );
  if (
    active.lines.some(
      ({ lineId, quantity }) =>
        remaining.has(lineId) &&
        compareSalesQuantities(remaining.get(lineId)!, quantity) < 0,
    )
  )
    throw new DomainError("ORDER_PICK_LINE_LOCKED", 409);
}

/** A matching delivery must carry the picked quantities and the frozen header
 * context. Combining unpicked units of a picked line obscures the pick receipt. */
export async function assertDeliveryMatchesPick(
  tx: DbTx,
  scope: Scope,
  order: {
    id: string;
    destination: SaleDestination | null;
    deliveryDetails?: { shippingMethod?: { id: string } | null } | null;
  },
  input: {
    destination: SaleDestination | null;
    shippingMethodId?: string | null;
    lines: readonly PickLine[];
  },
) {
  const active = await activeOrderPickLock(tx, scope, order.id);
  if (!active) return;
  if (
    input.destination?.kind !== order.destination?.kind ||
    input.destination?.country !== order.destination?.country ||
    (input.shippingMethodId ?? null) !==
      (order.deliveryDetails?.shippingMethod?.id ?? null)
  )
    throw new DomainError("ORDER_PICK_HEADER_LOCKED", 409);
  const proposed = new Map(
    input.lines.map(({ lineId, quantity }) => [lineId.toLowerCase(), quantity]),
  );
  if (!active.lines.some(({ lineId }) => proposed.has(lineId))) return;
  if (
    active.lines.some(
      ({ lineId, quantity }) =>
        compareSalesQuantities(proposed.get(lineId) ?? 0, quantity) !== 0,
    )
  )
    throw new DomainError("ORDER_PICK_DELIVERY_MISMATCH", 409);
  await assertPickStockRetained(
    tx,
    scope,
    order.id,
    active.lines.map(({ lineId }) => lineId),
  );
}

/** The trace allocator can change order when another lot becomes eligible.
 * Preserve the confirmed lot/serial and bin for every touched picked line. */
export async function assertPickStockRetained(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  touched: string[],
) {
  if (!touched.length) return;
  const active = await activePick(tx, scope, orderId);
  if (!active) return;
  const selected = new Set(
    active.lines
      .filter(({ lineId }) => touched.includes(lineId))
      .map(({ lineId }) => lineId),
  );
  if (!selected.size) return;
  // A legacy partially posted pick does not record enough information to
  // reconstruct its exact remaining trace selection.
  if (
    [...selected].some(
      (lineId) => compareSalesQuantities(active.posted.get(lineId) ?? 0, 0) > 0,
    )
  )
    throw new DomainError("ORDER_PICK_LINE_LOCKED", 409);
  const groups = new Map<
    string,
    { itemId: string; ownerLineId: string; quantity: number }
  >();
  const expected = active.pick.groups.flatMap(
    ({ binId, warehouseId, positions }) =>
      positions
        .filter(({ lineId }) => selected.has(lineId))
        .map((position) => {
          const key = position.lineId + ":" + position.itemId;
          const group = groups.get(key) ?? {
            itemId: position.itemId,
            ownerLineId: position.lineId,
            quantity: 0,
          };
          group.quantity += Number(position.quantity);
          groups.set(key, group);
          return [
            position.lineId,
            position.itemId,
            warehouseId,
            binId,
            position.traceId,
            position.quantity,
          ];
        }),
  );
  const stock = await readSalesPickStock(tx, scope, [...groups.values()]);
  const actual = stock.flatMap(
    ({ ownerLineId, itemId, warehouse, bin, slices }) =>
      slices.map(({ traceId, quantity }) => [
        ownerLineId,
        itemId,
        warehouse.id,
        bin.id,
        traceId,
        String(quantity),
      ]),
  );
  if (
    hash(actual.map((item) => JSON.stringify(item)).sort()) !==
    hash(expected.map((item) => JSON.stringify(item)).sort())
  )
    throw new DomainError("ORDER_PICK_LINE_LOCKED", 409);
}
