import { freightForDelivery, isAgreementFreight } from "./freight-agreement.ts";
import { assertPackDelivery } from "../../platform/packtisch/assignments.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  addSalesQuantities,
  compareSalesQuantities,
  normalizeSalesQuantity,
  subtractSalesQuantities,
  type SalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesDeliveryBookingInput,
  salesDeliveryBookingView,
  salesDeliveryPreviewInput,
  salesDispatchDeliveryBookingInput,
  salesDispatchDeliveryPreviewInput,
  type SalesDeliveryAssistant,
  type SalesDeliveryBooking,
  type SalesDeliveryPreview,
  type SalesDeliveryPreviewInput,
  type SalesDispatchDeliveryAssistant,
} from "../../../../../packages/schemas/src/sales-delivery-assistant.ts";
import type { ProductOperationAssessment } from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import { DomainError, hash } from "../../shared.ts";
import {
  assessProductOperation,
  assertSalesPickStockAccess,
  requireProductOperationAllowed,
  reservationReceiptKeys,
  reservationStockPositions,
} from "../inventory/contract.ts";
import { resolveSalesShippingMethod } from "./delivery-details.ts";
import { activeOrderPickLock, assertDeliveryMatchesPick } from "./pick-lock.ts";
import { assertDocumentShippingDestination } from "./document-addresses.ts";
import { requireModule } from "./gate.ts";
import { assertOrderAdvanceDelivery } from "./order-advances.ts";
import { orderShippingChargeLineId } from "./order-shipping-charge.ts";
import {
  regulatoryItems,
  regulatoryItemsByPosition,
  regulatoryLineArticles,
} from "./operations-context.ts";
import { assignPackParcelPortions } from "./pack-parcel-portions.ts";
import {
  assertDeliveryShippingMethodTax,
  bookOrderReservations,
  deliver,
  orderView,
  planOrderReservation,
  type OrderLine,
} from "./service.ts";
import { fulfilmentPositions, physicalLine } from "./set-fulfilment.ts";
import {
  availableWithin,
  MAX_STOCK_SALES_QUANTITY,
  stockPositionIds,
} from "./stock-availability.ts";

const positive = (qty: SalesQuantity) => compareSalesQuantities(qty, 0) > 0;
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
type Stock = Awaited<
  ReturnType<typeof reservationStockPositions>
>["positions"][number];
type Order = Awaited<ReturnType<typeof orderView>>;

function minimum(a: SalesQuantity, b: SalesQuantity) {
  return compareSalesQuantities(a, b) <= 0 ? a : b;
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
  const order = await orderView(tx, s, orderId, {
    includeFollowupDocuments: false,
  });
  assertWarehouseOpen(order);
  const lines = order.lines.filter(({ outstanding }) => positive(outstanding));
  const physical = lines.filter(
    (line) => physicalLine(line) && (!selected || selected.has(line.id)),
  );
  const ids = physical.flatMap(stockPositionIds);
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
  const stockLocations =
    stock && physical
      ? [
          ...new Set(
            stockPositionIds(line).flatMap((id) => {
              const position = stock.get(id);
              return position ? [position.location] : [];
            }),
          ),
        ]
      : [];
  return {
    lineId: line.id,
    description: line.articleName ?? line.description,
    ...(line.requiresServiceProof && { requiresServiceProof: true }),
    ...(unit && { unit }),
    outstanding: line.outstanding,
    reserved: line.reserved,
    ...(stockLocations.length > 0 && { stockLocations }),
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
    shippingMethod: order.deliveryDetails?.shippingMethod,
    lines: lines.map((line) => {
      const bound = minimum(line.outstanding, MAX_STOCK_SALES_QUANTITY);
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

async function dispatchSelection(tx: DbTx, s: Scope, order: Order) {
  // Keep the native assistant independent of dispatch module initialization.
  const { shippingPrerequisites, shippingReadinessForOrder } =
    await import("./shipping-readiness.ts");
  const readiness = await shippingReadinessForOrder(tx, s, order);
  if (readiness.state !== "ready" && readiness.state !== "picking")
    throw new DomainError(
      readiness.reasons[0] ?? "SHIPMENT_REVIEW_REQUIRED",
      409,
    );

  const pick =
    readiness.state === "picking"
      ? await activeOrderPickLock(tx, s, order.id)
      : null;
  if (readiness.state === "picking" && !pick)
    throw new DomainError("SHIPPING_READINESS_STALE", 409);
  let pickMethod: Awaited<ReturnType<typeof shippingPrerequisites>>["method"] =
    null;
  if (pick) {
    await assertSalesPickStockAccess(tx, s);
    const { method, reasons } = await shippingPrerequisites(
      tx,
      s,
      order,
      order.deliveryDetails?.shippingMethod?.id,
    );
    if (reasons.length) throw new DomainError(reasons[0]!, 409);
    pickMethod = method;
  }

  const physical = new Map(
    pick
      ? pick.lines.map(({ lineId, quantity }) => [lineId, quantity])
      : readiness.lines
          .filter(({ ready }) => positive(ready))
          .map(({ lineId, ready }) => [lineId, ready]),
  );
  for (const { lineId, outstanding, reserved } of readiness.lines) {
    const quantity = physical.get(lineId) ?? 0;
    if (compareSalesQuantities(quantity, minimum(outstanding, reserved)) > 0)
      throw new DomainError("SHIPPING_READINESS_STALE", 409);
    if (
      !readiness.partialDeliveryAllowed &&
      compareSalesQuantities(quantity, outstanding) !== 0
    )
      throw new DomainError("PARTIAL_DELIVERY_DISABLED", 409);
  }
  if (
    !physical.size ||
    [...physical].some(
      ([id]) => !readiness.lines.some(({ lineId }) => lineId === id),
    )
  )
    throw new DomainError("SHIPPING_READINESS_STALE", 409);

  // The generated freight line is part of the commercial delivery, not a reservation.
  const freightSourceId = orderShippingChargeLineId(order.id);
  const freight = order.lines.find(
    (line) =>
      line.sourceDraftLineId === freightSourceId &&
      !physicalLine(line) &&
      positive(line.outstanding),
  );
  if (physical.size + Number(Boolean(freight)) > 100)
    throw new DomainError("SHIPMENT_REVIEW_REQUIRED", 409);
  return {
    activePick: Boolean(pick),
    partialDeliveryAllowed: readiness.partialDeliveryAllowed,
    dispatchToken: hash({
      scope: tenant(s),
      orderId: order.id,
      version: order.version,
      commercialRevision: order.orderRevision,
      policyVersion: readiness.policyVersion,
      readinessToken: readiness.readinessToken,
      pick,
      pickMethod,
      freight: freight && { id: freight.id, quantity: freight.outstanding },
    }),
    physical,
    freight,
  };
}

export async function readDispatchDeliveryAssistant(
  tx: DbTx,
  s: Scope,
  orderId: string,
): Promise<SalesDispatchDeliveryAssistant> {
  const { requireDispatchWorkspace } = await import("./dispatch-access.ts");
  await requireDispatchWorkspace(tx, s);
  const { order, lines, stock } = await orderAndStock(tx, s, orderId);
  const selection = await dispatchSelection(tx, s, order);
  const free = new Map<string, number>();
  return {
    orderId: order.id,
    orderReference: order.externalKey,
    deliveredOn: await projectDay(tx, s),
    destination: order.destination,
    shippingMethod: order.deliveryDetails?.shippingMethod,
    dispatchToken: selection.dispatchToken,
    activePick: selection.activePick,
    partialDeliveryAllowed: selection.partialDeliveryAllowed,
    lines: lines.flatMap((line) => {
      const quantity =
        line.id === selection.freight?.id
          ? selection.freight.outstanding
          : selection.physical.get(line.id);
      if (quantity === undefined) return [];
      return [lineOverview(line, stock, free, quantity)];
    }),
  };
}

async function verifyDispatchSelection(
  tx: DbTx,
  s: Scope,
  order: Order,
  input: SalesDeliveryPreviewInput,
  dispatchToken: string,
) {
  const selection = await dispatchSelection(tx, s, order);
  if (selection.dispatchToken !== dispatchToken)
    throw new DomainError("SHIPPING_READINESS_STALE", 409);
  if (
    input.destination &&
    (input.destination.kind !== "delivery" ||
      input.destination.country !== order.destination?.country)
  )
    throw new DomainError("SHIPPING_ADDRESS_MISMATCH", 409);

  const proposed = new Map(
    input.lines.map(({ lineId, quantity }) => [lineId, quantity]),
  );
  const nativeFreight = freightForDelivery(order, input.lines);
  const included = new Set(nativeFreight.map(({ lineId }) => lineId));
  for (const line of order.lines) {
    if (included.has(line.id) && isAgreementFreight(order, line)) proposed.delete(line.id);
  }
  if (selection.freight) {
    const { id, outstanding } = selection.freight;
    if (compareSalesQuantities(proposed.get(id) ?? 0, outstanding) !== 0)
      throw new DomainError("DISPATCH_SELECTION_INVALID", 409);
    proposed.delete(id);
  }

  if (
    !proposed.size ||
    [...proposed].some(
      ([lineId, quantity]) =>
        compareSalesQuantities(quantity, selection.physical.get(lineId) ?? 0) >
        0,
    )
  )
    throw new DomainError("DISPATCH_SELECTION_INVALID", 409);
  if (
    (selection.activePick || !selection.partialDeliveryAllowed) &&
    [...selection.physical].some(
      ([lineId, quantity]) =>
        compareSalesQuantities(proposed.get(lineId) ?? 0, quantity) !== 0,
    )
  )
    throw new DomainError(
      selection.activePick
        ? "ORDER_PICK_DELIVERY_MISMATCH"
        : "PARTIAL_DELIVERY_DISABLED",
      409,
    );

  const inherited = order.deliveryDetails?.shippingMethod?.id;
  if (
    input.shippingMethodId === undefined ||
    input.shippingMethodId === inherited
  )
    return { token: dispatchToken };
  if (selection.activePick)
    throw new DomainError("ORDER_PICK_HEADER_LOCKED", 409);
  const { shippingPrerequisites } = await import("./shipping-readiness.ts");
  const { method, reasons } = await shippingPrerequisites(
    tx,
    s,
    order,
    input.shippingMethodId,
  );
  if (reasons.length) throw new DomainError(reasons[0]!, 409);
  return { token: dispatchToken, method };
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
  {
    assessDispatch = true,
    dispatchToken,
  }: {
    assessDispatch?: boolean;
    dispatchToken?: string;
  } = {},
) {
  const { order, stock } = await orderAndStock(
    tx,
    s,
    orderId,
    new Set(input.lines.map(({ lineId }) => lineId)),
  );
  const dispatch = dispatchToken
    ? await verifyDispatchSelection(tx, s, order, input, dispatchToken)
    : undefined;
  const destination = input.destination ?? order.destination;
  assertDocumentShippingDestination(
    order.documentAddresses?.shipping,
    destination,
  );
  const free = balancesFor(stock);
  const remaining = new Map(free);
  const byId = new Map(order.lines.map((line) => [line.id, line]));
  const planned = freightForDelivery(order, input.lines);
  if (planned.length > 100) throw new DomainError("SALES_SHIPPING_LINE_LIMIT", 422);
  const selected = planned.map(({ lineId, quantity }) => {
    const line = byId.get(lineId);
    if (!line) throw new DomainError("NOT_FOUND", 404);
    if (
      positive(line.performed) ||
      (line.serviceEligible &&
        (order.destination?.kind === "service" ||
          destination?.kind === "service"))
    )
      throw new DomainError("SALES_SERVICE_PROOF_REQUIRED", 409);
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

  const shippingMethod = await resolveSalesShippingMethod(
    tx,
    s,
    input.shippingMethodId,
    order.deliveryDetails?.shippingMethod,
  );
  await assertDeliveryMatchesPick(tx, s, order, {
    destination,
    shippingMethodId: shippingMethod?.id,
    lines: planned,
  });
  await assertDeliveryShippingMethodTax(
    tx,
    s,
    order,
    shippingMethod?.id ?? input.shippingMethodId,
    destination ?? undefined,
  );
  const approvalHash = hash({
    scope: tenant(s),
    actorId: s.userId,
    orderId: order.id,
    orderVersion: order.version,
    orderRevision: order.orderRevision,
    destination,
    date: input.deliveredOn,
    transport: input.transport,
    shippingMethod,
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
    ...(dispatch && { dispatch }),
  });
  const preview: SalesDeliveryPreview = {
    orderId: order.id,
    orderReference: order.externalKey,
    destination,
    deliveredOn: input.deliveredOn,
    shippingMethod,
    approvalHash,
    orderRevision: order.orderRevision,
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

async function prepareDispatchDelivery(tx: DbTx, s: Scope, orderId: string, raw: unknown) {
  const { requireDispatchWorkspace } = await import("./dispatch-access.ts");
  await requireDispatchWorkspace(tx, s);
  const { dispatchToken, ...fields } = salesDispatchDeliveryPreviewInput.parse(raw);
  return prepareDeliveryPlan(tx, s, orderId, normalizeDeliveryPreview(fields), { dispatchToken });
}

export async function previewDispatchDelivery(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
): Promise<SalesDeliveryPreview> {
  return (await prepareDispatchDelivery(tx, s, orderId, raw)).preview;
}

export async function previewPackDispatchDelivery(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
  pieces: Parameters<typeof assignPackParcelPortions>[1],
) {
  const { preview, selected } = await prepareDispatchDelivery(tx, s, orderId, raw);
  const parcels = assignPackParcelPortions(selected, pieces);
  const items = await regulatoryItemsByPosition(tx, s, selected, "commercial");
  const articles = new Map(selected.map(({ line }, index) => [
    line.id, regulatoryLineArticles(line, items[index]!),
  ]));
  return {
    preview,
    pieces: parcels.map((parcel) => ({
      ...parcel,
      articles: parcel.lines.map(({ lineId }) => articles.get(lineId)!),
    })),
  };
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
  {
    requireNewBooking = false,
    dispatchToken,
  }: {
    requireNewBooking?: boolean;
    dispatchToken?: string;
  } = {},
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
    ...(dispatchToken && { dispatchToken }),
  });
  const replay = await tx.financeDelivery.findFirst({
    where: { ...tenant(s), externalKey: reference },
  });
  if (replay) {
    if (
      requireNewBooking ||
      replay.orderId !== orderId ||
      replay.requestHash !== requestHash
    )
      throw new DomainError("RETRY_CONFLICT", 409);
    return bookingView(replay);
  }
  await assertPackDelivery(tx, s, orderId);
  const plan = await prepareDeliveryPlan(tx, s, orderId, input, {
    dispatchToken,
  });
  if (plan.preview.approvalHash !== approvalHash)
    throw new DomainError("DELIVERY_PREVIEW_CHANGED", 409);
  if (plan.order.version >= 2_147_483_647)
    throw new DomainError("ORDER_VERSION_CONFLICT", 409);
  await assertOrderAdvanceDelivery(
    tx,
    s,
    plan.order,
    plan.destination,
    plan.selected.every(({ line }) => physicalLine(line) || isAgreementFreight(plan.order, line)),
  );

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
  await completeDeliveryOrder(tx, s, plan.order, plan.preview.lines);
  return bookingView(delivery);
}

export async function bookDispatchDelivery(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
): Promise<SalesDeliveryBooking> {
  const { requireDispatchWorkspace } = await import("./dispatch-access.ts");
  await requireDispatchWorkspace(tx, s);
  const { dispatchToken, ...fields } =
    salesDispatchDeliveryBookingInput.parse(raw);
  return bookDelivery(tx, s, orderId, fields, { dispatchToken });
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
