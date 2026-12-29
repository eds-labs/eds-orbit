import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  compareSalesQuantities,
  normalizeSalesQuantity,
  subtractSalesQuantities,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesOrderReservationInput,
  salesOrderReservationKey,
  salesOrderReservationReceiptView,
  type SalesOrderReservationLine,
  type SalesOrderReservationReceipt,
  type SalesOrderReservationRequest,
  type SalesOrderReservations,
} from "../../../../../packages/schemas/src/sales-order-reservation.ts";
import { DomainError, hash } from "../../shared.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import {
  readReservationReceipt,
  reservationReceiptKeys,
  reservationStockPositions,
} from "../inventory/contract.ts";
import { visibleReservationBindings } from "./reservation-bindings.ts";
import { requireModule } from "./gate.ts";
import { WRITE } from "./permissions.ts";
import {
  bookOrderReservations,
  orderView,
  planOrderReservation,
  type OrderLine,
} from "./service.ts";
import { physicalLine, storedSetSnapshot } from "./set-fulfilment.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const notFound = () => new DomainError("NOT_FOUND", 404);

type Order = Awaited<ReturnType<typeof orderView>>;
type Stock = Awaited<
  ReturnType<typeof reservationStockPositions>
>["positions"][number];
type ReceiptMarker = NonNullable<
  Awaited<ReturnType<typeof readReservationReceipt>>
>;

function pinnedPositions(line: OrderLine) {
  const snapshot = storedSetSnapshot(line);
  if (snapshot)
    return snapshot.components
      .map(({ itemId, quantityPerSet }) => ({ itemId, quantityPerSet }))
      .sort((a, b) => a.itemId.localeCompare(b.itemId));
  return line.itemId
    ? [{ itemId: line.itemId, quantityPerSet: undefined }]
    : [];
}

function projectLine(
  s: Scope,
  order: Order,
  line: OrderLine,
  stock: ReadonlyMap<string, Stock>,
): SalesOrderReservationLine {
  const pinned = pinnedPositions(line);
  const versions: Array<
    Pick<Stock, "id" | "version" | "sku" | "location" | "unit">
  > = [];
  const positions = pinned.map(({ itemId, quantityPerSet }) => {
    const row = stock.get(itemId);
    if (!row) throw new DomainError("RESERVATION_POSITION_UNAVAILABLE", 409);
    const { sku, location, unit, onHand, reserved, available } = row;
    versions.push({ id: itemId, version: row.version, sku, location, unit });
    return {
      itemId,
      sku,
      location,
      unit,
      onHand,
      reserved,
      available,
      ...(quantityPerSet !== undefined && { quantityPerSet }),
    };
  });

  // Warehouse delivery consumes the reservation by the quantity delivered.
  // Supplier fulfillment travels a separate path without a stock reservation.
  return {
    lineId: line.id,
    description: line.articleName ?? line.description,
    unit:
      line.unitSnapshot?.unitCode ??
      (line.setSnapshot ? "set" : positions[0]?.unit),
    version: hash({
      ...tenant(s),
      orderId: order.id,
      orderVersion: order.version,
      lineId: line.id,
      quantity: line.quantity,
      reserved: line.reserved,
      delivered: line.delivered,
      canceled: line.canceled,
      stockVersions: versions,
    }),
    open: line.outstanding,
    bound: line.reserved,
    consumed: order.directFulfillment ? 0 : line.delivered,
    positions,
  };
}

async function ensureOrder(tx: DbTx, s: Scope, id: string) {
  const order = await tx.financeSaleOrder.findFirst({
    where: { ...tenant(s), id },
    select: { id: true },
  });
  if (!order) throw notFound();
}

function storedReceipt(
  marker: ReceiptMarker,
  orderId: string,
  externalKey: string,
) {
  const parsed = salesOrderReservationReceiptView.safeParse(
    marker.reservationReceipt,
  );
  if (
    !parsed.success ||
    parsed.data.orderId !== orderId ||
    parsed.data.externalKey !== externalKey
  )
    throw new DomainError("RESERVATION_RECEIPT_INVALID", 409);
  return parsed.data;
}

export async function readOrderReservations(
  tx: DbTx,
  s: Scope,
  orderId: string,
): Promise<SalesOrderReservations> {
  const order = await orderView(tx, s, orderId);
  const physical = order.lines.filter(physicalLine);
  const { canWrite, positions } = await reservationStockPositions(
    tx,
    s,
    physical.flatMap((line) =>
      pinnedPositions(line).map(({ itemId }) => itemId),
    ),
  );
  const stock = new Map(positions.map((row) => [row.id, row]));
  return {
    canWrite:
      canWrite &&
      can(s, WRITE) &&
      order.status === "open" &&
      !order.directFulfillment &&
      physical.some((line) => compareSalesQuantities(line.outstanding, 0) > 0),
    lines: physical.map((line) => projectLine(s, order, line, stock)),
    lifecycle: await visibleReservationBindings(tx, s, orderId),
  };
}

export async function setOrderReservation(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
): Promise<SalesOrderReservationReceipt> {
  await requireModule(tx, s);
  const input = salesOrderReservationInput.parse(raw);
  const quantity = normalizeSalesQuantity(input.quantity);
  const requestHash = hash({ orderId, actorId: s.userId, ...input, quantity });
  const { prefix, key } = reservationReceiptKeys(input.externalKey);

  await ensureOrder(tx, s, orderId);
  const prior = await readReservationReceipt(tx, s, key);
  if (prior) {
    if (prior.reason !== orderId || prior.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return storedReceipt(prior, orderId, input.externalKey);
  }

  const order = await orderView(tx, s, orderId);
  if (order.directFulfillment)
    throw new DomainError("ORDER_DIRECT_FULFILLMENT", 409);
  const line = order.lines.find(({ id }) => id === input.lineId);
  if (!line) throw notFound();
  if (!physicalLine(line))
    throw new DomainError("SERVICE_RESERVATION_NOT_REQUIRED", 409);
  if (
    order.status !== "open" ||
    compareSalesQuantities(line.outstanding, 0) <= 0
  )
    throw new DomainError("ORDER_RESERVATION_CLOSED", 409);
  const { positions } = await reservationStockPositions(
    tx,
    s,
    pinnedPositions(line).map(({ itemId }) => itemId),
    true,
  );
  const current = projectLine(
    s,
    order,
    line,
    new Map(positions.map((row) => [row.id, row])),
  );
  if (input.version !== current.version)
    throw new DomainError("ORDER_RESERVATION_CHANGED", 409);

  const change = planOrderReservation(
    line,
    subtractSalesQuantities(quantity, current.bound),
  );
  const booked = change.delta
    ? change.components
    : change.components.slice(0, 1);
  const receipt: SalesOrderReservationReceipt = {
    orderId,
    lineId: line.id,
    externalKey: input.externalKey,
    createdAt: new Date().toISOString(),
    before: current.bound,
    target: quantity,
    consumed: current.consumed,
    positions: booked.map(({ itemId, quantity: reservedDelta }) => ({
      itemId,
      reservedDelta,
    })),
  };
  await bookOrderReservations(tx, s, order, [change], {
    prefix,
    requestHash,
    receipt: { key, value: json(receipt) },
  });
  return receipt;
}

export async function readOrderReservationRequest(
  tx: DbTx,
  s: Scope,
  orderId: string,
  rawKey: unknown,
): Promise<SalesOrderReservationRequest> {
  await requireModule(tx, s);
  const externalKey = salesOrderReservationKey.parse(rawKey);
  await ensureOrder(tx, s, orderId);
  const prior = await readReservationReceipt(
    tx,
    s,
    reservationReceiptKeys(externalKey).key,
  );
  return {
    receipt:
      prior?.reason === orderId
        ? storedReceipt(prior, orderId, externalKey)
        : null,
  };
}
