import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  addSalesQuantities,
  compareSalesQuantities,
  normalizeSalesQuantity,
  salesQuantityDecimal,
  subtractSalesQuantities,
  type SalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesDeliveryBookingInput,
  salesDeliveryBookingView,
  salesDeliveryPreviewInput,
  type SalesDeliveryAssistant,
  type SalesDeliveryBooking,
  type SalesDeliveryPreview,
  type SalesDeliveryPreviewInput,
} from "../../../../../packages/schemas/src/sales-delivery-assistant.ts";
import type { ProductOperationAssessment } from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import { DomainError, hash } from "../../shared.ts";
import {
  assessProductOperation,
  requireProductOperationAllowed,
  reservationReceiptKeys,
  reservationStockPositions,
} from "../inventory/contract.ts";
import { assertDocumentShippingDestination } from "./document-addresses.ts";
import { requireModule } from "./gate.ts";
import { regulatoryItems } from "./operations-context.ts";
import {
  bookOrderReservations,
  deliver,
  orderView,
  planOrderReservation,
  type OrderLine,
} from "./service.ts";
import {
  fulfilmentPositions,
  physicalLine,
  storedSalesUnitSnapshot,
  storedSetSnapshot,
} from "./set-fulfilment.ts";

const positive = (qty: SalesQuantity) => compareSalesQuantities(qty, 0) > 0;
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const MAX_ASSISTANT_QUANTITY = 1_000_000;
const RESOLUTION = 1_000_000n;
type Stock = Awaited<
  ReturnType<typeof reservationStockPositions>
>["positions"][number];
type Order = Awaited<ReturnType<typeof orderView>>;

function minimum(a: SalesQuantity, b: SalesQuantity) {
  return compareSalesQuantities(a, b) <= 0 ? a : b;
}

function stocksOf(line: OrderLine) {
  const set = storedSetSnapshot(line);
  return set
    ? set.components.map(({ itemId }) => itemId)
    : line.itemId
      ? [line.itemId]
      : [];
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

/** Find the largest representable additional commercial quantity with enough
 * stock. No conversion quantizes a dispatch quantity into a partial stock unit. */
function availableWithin(
  line: OrderLine,
  balances: ReadonlyMap<string, number>,
  remaining: SalesQuantity = MAX_ASSISTANT_QUANTITY,
): SalesQuantity {
  if (!positive(remaining)) return 0;
  const set = storedSetSnapshot(line);
  if (set) {
    return Math.min(
      Math.floor(Number(remaining)),
      ...set.components.map(({ itemId, quantityPerSet }) =>
        Math.floor((balances.get(itemId) ?? 0) / quantityPerSet),
      ),
    );
  }
  if (!line.itemId) return 0;
  const factor = storedSalesUnitSnapshot(line);
  const numerator = BigInt(factor?.numerator ?? "1");
  const divisor = RESOLUTION * BigInt(factor?.denominator ?? "1");
  const step = divisor / gcd(numerator, divisor);
  const parts = salesQuantityDecimal(remaining).split(".");
  const limit =
    BigInt(parts[0]!) * RESOLUTION + BigInt((parts[1] ?? "").padEnd(6, "0"));
  const available =
    (BigInt(balances.get(line.itemId) ?? 0) * divisor) / numerator;
  const units = ((available < limit ? available : limit) / step) * step;
  return normalizeSalesQuantity(
    `${units / RESOLUTION}.${String(units % RESOLUTION).padStart(6, "0")}`,
  );
}

function trackRequirement(
  balances: Map<string, number>,
  line: OrderLine,
  extra: SalesQuantity,
) {
  if (!positive(extra)) return;
  for (const { itemId, quantity } of fulfilmentPositions(line, extra)) {
    const next = (balances.get(itemId) ?? 0) - quantity;
    if (next < 0) throw new DomainError("DELIVERY_STOCK_UNAVAILABLE", 409);
    balances.set(itemId, next);
  }
}

function assertWarehouseOpen(order: Order) {
  if (order.directFulfillment)
    throw new DomainError("ORDER_DIRECT_FULFILLMENT", 409);
  if (
    order.status !== "open" ||
    !order.lines.some(({ outstanding }) => positive(outstanding))
  )
    throw new DomainError("DELIVERY_ORDER_CLOSED", 409);
}

async function orderAndStock(
  tx: DbTx,
  s: Scope,
  orderId: string,
  selected?: ReadonlySet<string>,
) {
  const order = await orderView(tx, s, orderId);
  assertWarehouseOpen(order);
  const lines = order.lines.filter(({ outstanding }) => positive(outstanding));
  const physical = lines.filter(
    (line) => physicalLine(line) && (!selected || selected.has(line.id)),
  );
  const ids = physical.flatMap(stocksOf);
  let rows: Stock[] | null = [];
  if (ids.length) {
    try {
      rows = (await reservationStockPositions(tx, s, ids, true)).positions;
    } catch (error) {
      // Service fulfilment remains usable when the optional Inventory module
      // is absent. The preview for a selected stock line still fails closed.
      if (
        selected ||
        !(error instanceof DomainError) ||
        ![403, 404].includes(error.status)
      )
        throw error;
      rows = null;
    }
  }
  return {
    order,
    lines,
    stock: rows === null ? null : new Map(rows.map((row) => [row.id, row])),
  };
}

function lineOverview(
  line: OrderLine,
  stock: ReadonlyMap<string, Stock> | null,
  balances: ReadonlyMap<string, number>,
  recommended: SalesQuantity,
): SalesDeliveryAssistant["lines"][number] {
  const physical = physicalLine(line);
  const unit =
    line.unitSnapshot?.unitCode ??
    (line.setSnapshot
      ? "set"
      : line.itemId
        ? stock?.get(line.itemId)?.unit
        : undefined);
  return {
    lineId: line.id,
    description: line.articleName ?? line.description,
    ...(unit && { unit }),
    outstanding: line.outstanding,
    reserved: line.reserved,
    available:
      physical && stock !== null ? availableWithin(line, balances) : null,
    recommended,
    physical,
  };
}

function balancesFor(stock: ReadonlyMap<string, Stock> | null) {
  return new Map(
    stock ? [...stock].map(([id, position]) => [id, position.available]) : [],
  );
}

async function projectDay(tx: DbTx, s: Scope) {
  const project = await tx.project.findUnique({
    where: { id: s.projectId },
    select: { timezone: true },
  });
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: project?.timezone ?? "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return date.format(new Date());
}

export async function readDeliveryAssistant(
  tx: DbTx,
  s: Scope,
  orderId: string,
  sharedAvailability?: Map<string, number>,
): Promise<SalesDeliveryAssistant> {
  const { order, lines, stock } = await orderAndStock(tx, s, orderId);
  const free = balancesFor(stock);
  const remaining = sharedAvailability ?? new Map(free);
  if (sharedAvailability) {
    for (const [id, quantity] of free)
      if (!sharedAvailability.has(id)) sharedAvailability.set(id, quantity);
  }
  return {
    orderId: order.id,
    orderReference: order.externalKey,
    deliveredOn: await projectDay(tx, s),
    destination: order.destination,
    lines: lines.map((line) => {
      const bound = minimum(line.outstanding, MAX_ASSISTANT_QUANTITY);
      if (!physicalLine(line)) return lineOverview(line, stock, free, bound);
      if (stock === null) return lineOverview(line, stock, free, 0);
      const reserve = minimum(line.reserved, bound);
      const extra = availableWithin(
        line,
        remaining,
        subtractSalesQuantities(bound, reserve),
      );
      trackRequirement(remaining, line, extra);
      return lineOverview(
        line,
        stock,
        free,
        addSalesQuantities(reserve, extra),
      );
    }),
  };
}

export function normalizeDeliveryPreview(
  input: SalesDeliveryPreviewInput,
): SalesDeliveryPreviewInput {
  return {
    ...input,
    lines: input.lines
      .map(({ lineId, quantity }) => ({
        lineId,
        quantity: normalizeSalesQuantity(quantity),
      }))
      .sort((a, b) => a.lineId.localeCompare(b.lineId)),
  };
}

export function deliveryAssessmentState(
  assessments: ProductOperationAssessment[],
) {
  return assessments.map(
    ({ action, configured, decision, issues, revisions }) =>
      hash({ action, configured, decision, issues, revisions }),
  );
}

export async function prepareDeliveryPlan(
  tx: DbTx,
  s: Scope,
  orderId: string,
  input: SalesDeliveryPreviewInput,
  { assessDispatch = true }: { assessDispatch?: boolean } = {},
) {
  const { order, stock } = await orderAndStock(
    tx,
    s,
    orderId,
    new Set(input.lines.map(({ lineId }) => lineId)),
  );
  const destination = input.destination ?? order.destination;
  assertDocumentShippingDestination(
    order.documentAddresses?.shipping,
    destination,
  );
  const free = balancesFor(stock);
  const remaining = new Map(free);
  const byId = new Map(order.lines.map((line) => [line.id, line]));
  const selected = input.lines.map(({ lineId, quantity }) => {
    const line = byId.get(lineId);
    if (!line) throw new DomainError("NOT_FOUND", 404);
    if (compareSalesQuantities(quantity, line.outstanding) > 0)
      throw new DomainError("DELIVERY_QUANTITY_EXCEEDS_OUTSTANDING", 409);
    if (physicalLine(line) && destination?.kind === "service")
      throw new DomainError("ORDER_PHYSICAL_DESTINATION_REQUIRED", 409);
    fulfilmentPositions(line, quantity);
    const reservedForDelivery = physicalLine(line)
      ? minimum(quantity, line.reserved)
      : quantity;
    const extra = subtractSalesQuantities(quantity, reservedForDelivery);
    trackRequirement(remaining, line, extra);
    return { line, quantity, extra };
  });
  const reference = { kind: "order" as const, id: order.id };
  const shared = {
    destinationCountry: destination?.country ?? null,
    reference,
  };
  const assessments: ProductOperationAssessment[] = [];
  const reservations = selected
    .filter(({ extra }) => positive(extra))
    .map(({ line, extra }) => planOrderReservation(line, extra));
  if (reservations.length) {
    const items = await regulatoryItems(
      tx,
      s,
      reservations.map(({ line, delta }) => ({ line, quantity: delta })),
    );
    if (items.length)
      assessments.push(
        await assessProductOperation(tx, s, {
          ...shared,
          action: "reserve",
          items,
        }),
      );
  }
  if (assessDispatch) {
    const dispatchItems = await regulatoryItems(tx, s, selected);
    if (dispatchItems.length)
      assessments.push(
        await assessProductOperation(tx, s, {
          ...shared,
          action: "dispatch",
          items: dispatchItems,
          shipment: input.transport ?? null,
        }),
      );
  }
  for (const assessment of assessments)
    requireProductOperationAllowed(assessment);

  const approvalHash = hash({
    scope: tenant(s),
    actorId: s.userId,
    orderId: order.id,
    orderVersion: order.version,
    orderRevision: order.orderRevision,
    destination,
    date: input.deliveredOn,
    transport: input.transport,
    lines: selected.map(({ line, quantity, extra }) => ({
      lineId: line.id,
      quantity,
      extra,
      ordered: line.quantity,
      reserved: line.reserved,
      canceled: line.canceled,
      delivered: line.delivered,
      unitSnapshot: line.unitSnapshot,
      setVersionId: line.setVersionId,
    })),
    stock: stock
      ? [...stock.values()].sort((a, b) => a.id.localeCompare(b.id))
      : null,
    assessments: deliveryAssessmentState(assessments),
  });
  const preview: SalesDeliveryPreview = {
    orderId: order.id,
    orderReference: order.externalKey,
    destination,
    deliveredOn: input.deliveredOn,
    approvalHash,
    lines: selected.map(({ line, quantity, extra }) => ({
      ...lineOverview(line, stock, free, quantity),
      quantity,
      additionalReservation: extra,
      remaining: subtractSalesQuantities(line.outstanding, quantity),
    })),
  };
  return { order, destination, preview, reservations, selected, free };
}

export async function previewDelivery(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
): Promise<SalesDeliveryPreview> {
  return (
    await prepareDeliveryPlan(
      tx,
      s,
      orderId,
      normalizeDeliveryPreview(salesDeliveryPreviewInput.parse(raw)),
    )
  ).preview;
}

function bookingView(
  row: Awaited<ReturnType<typeof deliver>>,
): SalesDeliveryBooking {
  return salesDeliveryBookingView.parse({
    id: row.id,
    reference: row.externalKey,
    orderId: row.orderId,
    orderRevision: row.orderRevision ?? undefined,
    deliveredOn: row.deliveredOn.toISOString().slice(0, 10),
    lines: row.lines,
  });
}

export async function bookDelivery(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
): Promise<SalesDeliveryBooking> {
  await requireModule(tx, s);
  const { externalKey, approvalHash, confirmed, ...fields } =
    salesDeliveryBookingInput.parse(raw);
  const input = normalizeDeliveryPreview(fields);
  const reference = `DLV-${externalKey.toUpperCase()}`;
  const requestHash = hash({
    operation: "delivery-assistant",
    ...tenant(s),
    actorId: s.userId,
    orderId,
    input,
    externalKey,
    approvalHash,
    confirmed,
  });
  const replay = await tx.financeDelivery.findFirst({
    where: { ...tenant(s), externalKey: reference },
  });
  if (replay) {
    if (replay.orderId !== orderId || replay.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return bookingView(replay);
  }
  const plan = await prepareDeliveryPlan(tx, s, orderId, input);
  if (plan.preview.approvalHash !== approvalHash)
    throw new DomainError("DELIVERY_PREVIEW_CHANGED", 409);
  if (plan.order.version >= 2_147_483_647)
    throw new DomainError("ORDER_VERSION_CONFLICT", 409);

  await bookOrderReservations(
    tx,
    s,
    { id: orderId, destination: plan.destination },
    plan.reservations,
    {
      prefix:
        reservationReceiptKeys(externalKey).prefix + "delivery-assistant:",
      requestHash,
    },
  );
  const delivery = await deliver(
    tx,
    s,
    orderId,
    {
      ...input,
      externalKey: reference,
      destination: plan.destination ?? undefined,
    },
    { requestHash },
  );
  await completeDeliveryOrder(tx, s, plan.order, input.lines);
  return bookingView(delivery);
}

export async function completeDeliveryOrder(
  tx: DbTx,
  s: Scope,
  order: Order,
  lines: SalesDeliveryPreviewInput["lines"],
) {
  const posted = new Map(
    lines.map(({ lineId, quantity }) => [lineId, quantity]),
  );
  const complete = order.lines.every(
    (line) =>
      compareSalesQuantities(line.outstanding, posted.get(line.id) ?? 0) === 0,
  );
  const { count } = await tx.financeSaleOrder.updateMany({
    where: {
      ...tenant(s),
      id: order.id,
      version: order.version,
      status: "open",
    },
    data: { version: { increment: 1 }, ...(complete && { status: "closed" }) },
  });
  if (count !== 1) throw new DomainError("ORDER_VERSION_CONFLICT", 409);
}
