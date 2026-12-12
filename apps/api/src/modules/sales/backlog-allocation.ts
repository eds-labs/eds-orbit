import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  addSalesQuantities,
  compareSalesQuantities,
  subtractSalesQuantities,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ProductOperationAssessment } from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import {
  salesBacklogAllocationReceiptView,
  salesBacklogBookInput,
  salesBacklogSelectionInput,
  type SalesBacklogAllocation,
  type SalesBacklogAllocationReceipt,
  type SalesBacklogSelection,
} from "../../../../../packages/schemas/src/sales-backlog.ts";
import { DomainError, hash } from "../../shared.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import {
  assessProductOperation,
  readReservationReceipt,
  requireProductOperationAllowed,
  reservationReceiptKeys,
  reservationStockPositions,
} from "../inventory/contract.ts";
import { deliveryAssessmentState } from "./delivery-assistant.ts";
import { requireModule } from "./gate.ts";
import { regulatoryItems } from "./operations-context.ts";
import { WRITE } from "./permissions.ts";
import {
  bookOrderReservations,
  orderView,
  planOrderReservation,
  type OrderLine,
} from "./service.ts";
import { physicalLine } from "./set-fulfilment.ts";
import {
  availableWithin,
  MAX_STOCK_SALES_QUANTITY,
  stockPositionIds,
} from "./stock-availability.ts";

type Order = Awaited<ReturnType<typeof orderView>>;
type ReservationPlan = ReturnType<typeof planOrderReservation>;

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const positionUnavailable = () =>
  new DomainError("BACKLOG_ALLOCATION_POSITION_UNAVAILABLE", 409);
const stale = () => new DomainError("BACKLOG_ALLOCATION_CHANGED", 409);

function orderedSelection(lines: SalesBacklogSelection["lines"]) {
  return [...lines].sort(
    (a, b) =>
      a.orderId.localeCompare(b.orderId) || a.lineId.localeCompare(b.lineId),
  );
}

async function selectedPositions(
  tx: DbTx,
  s: Scope,
  lines: SalesBacklogSelection["lines"],
) {
  const orders = new Map<string, Order>();
  const positions: { order: Order; line: OrderLine }[] = [];
  for (const { orderId, lineId } of lines) {
    const order = orders.get(orderId) ?? (await orderView(tx, s, orderId));
    orders.set(orderId, order);
    const line = order.lines.find(({ id }) => id === lineId);
    if (!line) throw new DomainError("NOT_FOUND", 404);
    if (
      order.status !== "open" ||
      order.directFulfillment ||
      order.destination?.kind === "service" ||
      !physicalLine(line)
    )
      throw positionUnavailable();
    positions.push({ order, line });
  }
  return positions.sort(
    (a, b) =>
      a.order.createdAt.getTime() - b.order.createdAt.getTime() ||
      a.order.id.localeCompare(b.order.id) ||
      a.line.position - b.line.position ||
      a.line.id.localeCompare(b.line.id),
  );
}

async function prepare(
  tx: DbTx,
  s: Scope,
  selection: SalesBacklogSelection["lines"],
) {
  const positions = await selectedPositions(tx, s, selection);
  const { positions: stock } = await reservationStockPositions(
    tx,
    s,
    positions.flatMap(({ line }) => stockPositionIds(line)),
    true,
  );
  const remaining = new Map(stock.map(({ id, available }) => [id, available]));
  const stockById = new Map(stock.map((row) => [row.id, row]));
  const items: SalesBacklogAllocation["items"] = [];
  const plans = new Map<string, { order: Order; changes: ReservationPlan[] }>();
  for (const { order, line } of positions) {
    const targetLimit =
      compareSalesQuantities(line.outstanding, MAX_STOCK_SALES_QUANTITY) > 0
        ? MAX_STOCK_SALES_QUANTITY
        : line.outstanding;
    const need = subtractSalesQuantities(targetLimit, line.reserved);
    const allocate = availableWithin(line, remaining, need);
    if (compareSalesQuantities(allocate, 0) > 0) {
      const change = planOrderReservation(line, allocate);
      for (const { itemId, quantity } of change.components) {
        const available = (remaining.get(itemId) ?? 0) - quantity;
        if (available < 0)
          throw new DomainError("BACKLOG_ALLOCATION_UNAVAILABLE", 409);
        remaining.set(itemId, available);
      }
      const plan = plans.get(order.id) ?? { order, changes: [] };
      plan.changes.push(change);
      plans.set(order.id, plan);
    }
    items.push({
      orderId: order.id,
      orderReference: order.externalKey,
      lineId: line.id,
      article: line.articleName ?? line.description,
      unit:
        line.unitSnapshot?.unitCode ??
        (line.setSnapshot
          ? "set"
          : (line.itemId && stockById.get(line.itemId)?.unit) || null),
      open: line.outstanding,
      reserved: line.reserved,
      allocate,
      target: addSalesQuantities(line.reserved, allocate),
    });
  }

  const assessments: ProductOperationAssessment[] = [];
  for (const { order, changes } of plans.values()) {
    const products = await regulatoryItems(
      tx,
      s,
      changes.map(({ line, delta: quantity }) => ({ line, quantity })),
    );
    if (products.length) {
      const assessment = await assessProductOperation(tx, s, {
        action: "reserve",
        items: products,
        destinationCountry: order.destination?.country ?? null,
        reference: { kind: "order", id: order.id },
      });
      requireProductOperationAllowed(assessment);
      assessments.push(assessment);
    }
  }

  const approvalHash = hash({
    operation: "backlog-allocation",
    ...tenant(s),
    actorId: s.userId,
    items,
    positions: positions.map(({ order, line }) => ({
      orderId: order.id,
      orderVersion: order.version,
      orderRevision: order.orderRevision,
      destination: order.destination,
      lineId: line.id,
      quantity: line.quantity,
      delivered: line.delivered,
      canceled: line.canceled,
      unitSnapshot: line.unitSnapshot,
      setVersionId: line.setVersionId,
    })),
    stock: stock.sort((a, b) => a.id.localeCompare(b.id)),
    assessments: deliveryAssessmentState(assessments),
  });
  return { preview: { approvalHash, items }, plans };
}

export async function previewBacklogAllocation(
  tx: DbTx,
  s: Scope,
  raw: unknown,
): Promise<SalesBacklogAllocation> {
  await requireModule(tx, s);
  authorize(s, WRITE);
  const { lines } = salesBacklogSelectionInput.parse(raw);
  return (await prepare(tx, s, orderedSelection(lines))).preview;
}

export async function bookBacklogAllocation(
  tx: DbTx,
  s: Scope,
  raw: unknown,
): Promise<SalesBacklogAllocationReceipt> {
  await requireModule(tx, s);
  authorize(s, WRITE);
  const input = salesBacklogBookInput.parse(raw);
  const lines = orderedSelection(input.lines);
  const requestHash = hash({
    operation: "backlog-allocation",
    ...tenant(s),
    actorId: s.userId,
    ...input,
    lines,
  });
  const { prefix, key } = reservationReceiptKeys(
    `backlog:${input.externalKey}`,
  );
  const prior = await readReservationReceipt(tx, s, key);
  if (prior) {
    if (prior.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    const receipt = salesBacklogAllocationReceiptView.safeParse(
      prior.reservationReceipt,
    );
    if (
      !receipt.success ||
      receipt.data.externalKey !== input.externalKey ||
      receipt.data.approvalHash !== input.approvalHash ||
      receipt.data.items.find(
        ({ allocate }) => compareSalesQuantities(allocate, 0) > 0,
      )?.orderId !== prior.reason
    )
      throw new DomainError("RESERVATION_RECEIPT_INVALID", 409);
    return receipt.data;
  }

  const { preview, plans } = await prepare(tx, s, lines).catch(
    (error: unknown) => {
      if (
        error instanceof DomainError &&
        [
          "BACKLOG_ALLOCATION_POSITION_UNAVAILABLE",
          "RESERVATION_POSITION_UNAVAILABLE",
          "SALES_ORDER_DRAFT_NOT_RELEASED",
        ].includes(error.code)
      )
        throw stale();
      throw error;
    },
  );
  if (preview.approvalHash !== input.approvalHash) throw stale();
  if (!plans.size) throw new DomainError("BACKLOG_ALLOCATION_UNAVAILABLE", 409);

  const receipt = { ...preview, externalKey: input.externalKey };
  // The immutable group receipt shares the first reservation movement and its
  // transaction. Inventory does not need a separate Sales allocation store.
  let mark: { key: string; value: ReturnType<typeof json> } | undefined = {
    key,
    value: json(receipt),
  };
  for (const { order, changes } of plans.values()) {
    await bookOrderReservations(tx, s, order, changes, {
      prefix,
      requestHash,
      ...(mark && { receipt: mark }),
    });
    mark = undefined;
  }
  return receipt;
}
