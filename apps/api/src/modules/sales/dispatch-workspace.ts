import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  compareSalesQuantities,
  normalizeSalesQuantity,
  type SalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { salesShippingMethod } from "../../../../../packages/schemas/src/sales-delivery-details.ts";
import {
  salesDispatchEligibilityInput,
  salesDispatchQuery,
  type SalesDispatchDetail,
  type SalesDispatchEligibility,
  type SalesDispatchPage,
  type SalesDispatchRow,
} from "../../../../../packages/schemas/src/sales-dispatch-workspace.ts";
import { salesShippingReadinessReason } from "../../../../../packages/schemas/src/sales-shipping-readiness.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { reservationStockPositions } from "../inventory/contract.ts";
import { readDispatchTransport } from "../logistics/contract.ts";
import {
  deliveriesLinkedToOrders,
  deliveryPositionOrderId,
  readDeliverySourceGroups,
  recordedDeliveryPositions,
} from "./delivery-sources.ts";
import { readDispatchDeliveryAssistant } from "./delivery-assistant.ts";
import { requireDispatchWorkspace } from "./dispatch-access.ts";
import { WRITE } from "./permissions.ts";
import { activeOrderPickLock } from "./pick-lock.ts";
import { orderOutstanding } from "./service.ts";
import {
  physicalLine,
  shipmentLineQuantity,
  storedSalesUnitSnapshot,
} from "./set-fulfilment.ts";
import { readShippingReadiness } from "./shipping-readiness.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const cursorParts = z.tuple([
  z.union([z.iso.date(), z.literal("~")]),
  z.uuid(),
]);
const maxDeliveriesPerOrder = 250;
const scanTimeMs = 3_000;

type DispatchQuery = z.output<typeof salesDispatchQuery>;
type Candidate = {
  id: string;
  reference: string;
  customer: string | null;
  sortDay: string;
  method: unknown;
  saleStatus: string;
  warehouseDestination: boolean;
};
type StockLine = Pick<
  Prisma.FinanceSaleLineGetPayload<object>,
  | "id"
  | "description"
  | "quantity"
  | "reserved"
  | "delivered"
  | "performed"
  | "canceled"
  | "itemId"
  | "setSnapshot"
  | "unitSnapshot"
>;
type DispatchDelivery = SalesDispatchDetail["deliveries"][number];
const deliveryDestinationKind = z.object({ kind: z.string() });

function candidates(
  tx: DbTx,
  s: Scope,
  query: Partial<DispatchQuery>,
  limit: number,
  orderIds?: readonly string[],
) {
  const cursor = query.cursor
    ? cursorParts.parse(query.cursor.split(":"))
    : undefined;
  const text = query.q
    ? "%" + query.q.replace(/[\\%_]/gu, "\\$&") + "%"
    : undefined;
  return tx.$queryRaw<Candidate[]>`
    WITH scoped_orders AS (
      SELECT sale.id, sale."externalKey" AS reference, sale.status AS "saleStatus",
        snapshot.document #>> '{recipient,name}' AS customer,
        destination.kind NOT IN ('pickup', 'service') AS "warehouseDestination",
        CASE WHEN promised.day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                    AND pg_input_is_valid(promised.day, 'date') THEN promised.day END AS day,
        CASE WHEN revision.document IS NOT NULL
             THEN revision.document #> '{deliveryDetails,shippingMethod}'
             WHEN sale."offerId" IS NOT NULL THEN offer_details."shippingMethod"
             ELSE sale."releaseSnapshot" #> '{deliveryDetails,shippingMethod}' END AS method
      FROM "FinanceSaleOrder" sale
      LEFT JOIN "FinanceSaleOffer" offer
        ON (offer."workspaceId", offer."projectId", offer.id) =
           (sale."workspaceId", sale."projectId", sale."offerId")
      LEFT JOIN "SalesOfferDeliveryDetails" offer_details
        ON (offer_details."workspaceId", offer_details."projectId", offer_details."offerId") =
           (sale."workspaceId", sale."projectId", sale."offerId")
      LEFT JOIN LATERAL (
        SELECT rev.document FROM "SalesOrderRevision" rev
        WHERE (rev."workspaceId", rev."projectId", rev."orderId") =
              (sale."workspaceId", sale."projectId", sale.id)
          AND rev.revision > coalesce(sale."releaseVersion", 1)
        ORDER BY rev.revision DESC
        LIMIT 1
      ) revision ON true
      CROSS JOIN LATERAL (
        SELECT coalesce(revision.document->'snapshot',
          CASE WHEN sale."offerId" IS NULL THEN sale."releaseSnapshot" ELSE offer.snapshot END
        ) AS document
      ) snapshot
      CROSS JOIN LATERAL (SELECT snapshot.document->>'promisedDeliveryOn' AS day) promised
      CROSS JOIN LATERAL (
        SELECT coalesce(sale.destination->>'kind', snapshot.document#>>'{destination,kind}', '') AS kind
      ) destination
      WHERE sale."workspaceId" = ${s.workspaceId}::uuid
        AND sale."projectId" = ${s.projectId}::uuid
        AND sale.status <> 'draft'
        AND NOT sale."directFulfillment" AND NOT sale."immediateSale" AND NOT sale."noChargeReplacement"
        AND (sale."releaseVersion" IS NOT NULL OR offer."acceptedAt" IS NOT NULL)
        ${orderIds ? Prisma.sql`AND sale.id = ANY(${orderIds}::uuid[])` : Prisma.empty}
        AND EXISTS (
          SELECT 1 FROM "FinanceSaleLine" line
          WHERE (line."workspaceId", line."projectId", line."orderId") =
                (sale."workspaceId", sale."projectId", sale.id)
            AND (line."itemId" IS NOT NULL OR jsonb_typeof(line."setSnapshot") = 'object')
            AND (line.delivered > 0 OR (
              sale.status = 'open' AND destination.kind NOT IN ('pickup', 'service')
              AND line.quantity > line.delivered + line.performed + line.canceled
            ))
        )
    )
    SELECT id, reference, customer, coalesce(day, '~') AS "sortDay", method, "saleStatus", "warehouseDestination"
    FROM scoped_orders
    WHERE true
      ${text ? Prisma.sql`AND (reference ILIKE ${text} OR customer ILIKE ${text})` : Prisma.empty}
      ${query.shippingMethodId ? Prisma.sql`AND lower(method->>'id') = ${query.shippingMethodId}` : Prisma.empty}
      ${query.from ? Prisma.sql`AND day >= ${query.from}` : Prisma.empty}
      ${query.to ? Prisma.sql`AND day <= ${query.to}` : Prisma.empty}
      ${cursor ? Prisma.sql`AND (coalesce(day, '~') COLLATE "C", id) > (${cursor[0]}, ${cursor[1]}::uuid)` : Prisma.empty}
    ORDER BY coalesce(day, '~') COLLATE "C", id
    LIMIT ${limit}
  `;
}

function addQuantity(
  map: Map<string, number>,
  lineId: string,
  quantity: number,
) {
  map.set(lineId, (map.get(lineId) ?? 0) + quantity);
}

function comparableQuantity(
  line: StockLine,
  quantity: SalesQuantity | Prisma.Decimal,
) {
  try {
    return shipmentLineQuantity(line, quantity);
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof DomainError)
      return null;
    throw error;
  }
}

function warehouseUnit(line: StockLine) {
  const parsed = z
    .object({
      unitCode: z.string(),
      baseUnitCode: z.string().nullable(),
    })
    .safeParse(line.unitSnapshot);
  return parsed.success ? parsed.data : undefined;
}

function displayShipped(line: StockLine, shipped: number, unknown: boolean) {
  if (unknown) return { shipped: null };
  if (!shipped || line.setSnapshot) return { shipped };
  const unit = storedSalesUnitSnapshot(line);
  if (!unit) return { shipped };
  const scale = 1_000_000n;
  const count = BigInt(shipped) * BigInt(unit.denominator) * scale;
  const factor = BigInt(unit.numerator);
  if (count % factor) {
    return {
      shipped: null,
      shippedBase: { quantity: shipped, unit: unit.baseUnitCode ?? undefined },
    };
  }
  const exact = count / factor;
  return {
    shipped: normalizeSalesQuantity(
      `${exact / scale}.${String(exact % scale).padStart(6, "0")}`,
    ),
  };
}

/** Parcel quantities are in native stock units, or whole sets. Compare within
 * each delivery before aggregating and never borrow another source's lines. */
async function transportFacts(
  tx: DbTx,
  s: Scope,
  orderId: string,
  lines: StockLine[],
  includeLegacyWarehouseDeliveries: boolean,
) {
  const rows = await tx.financeDelivery.findMany({
    where: {
      ...(await deliveriesLinkedToOrders(tx, s, [orderId])),
      directFulfillment: false,
    },
    select: {
      id: true,
      orderId: true,
      externalKey: true,
      deliveredOn: true,
      destination: true,
      lines: true,
    },
    orderBy: [{ deliveredOn: "desc" }, { id: "desc" }],
    take: maxDeliveriesPerOrder + 1,
  });
  const retained = rows.slice(0, maxDeliveriesPerOrder);
  const sources = await readDeliverySourceGroups(tx, s, retained);
  const outbound = await readDispatchTransport(
    tx,
    s,
    retained.map(({ id }) => id),
  );
  const byLine = new Map(lines.map((line) => [line.id, line]));
  const booked = new Map<string, number>();
  const outboundBooked = new Map<string, number>();
  const shipped = new Map<string, number>();
  const deliveries: DispatchDelivery[] = [];
  let unknown = rows.length > retained.length;

  for (const delivery of retained) {
    const kind = deliveryDestinationKind.safeParse(delivery.destination).data
      ?.kind;
    const warehouseDelivery =
      kind === "delivery" ||
      (kind === undefined && includeLegacyWarehouseDeliveries);
    const ref = {
      id: delivery.id,
      reference: delivery.externalKey,
      deliveredOn: delivery.deliveredOn.toISOString().slice(0, 10),
    };
    const source = sources.get(delivery.id);
    const positions = recordedDeliveryPositions.safeParse(delivery.lines);
    if (!positions.success) {
      unknown = true;
      if (warehouseDelivery) deliveries.push({ ...ref, shipments: [] });
      continue;
    }
    const expected = new Map<string, number>();
    for (const position of positions.data) {
      const line = byLine.get(position.lineId);
      if (!line) continue;
      if (deliveryPositionOrderId(position, delivery, source) !== orderId) {
        unknown = true;
        continue;
      }
      const quantity = comparableQuantity(line, position.quantity);
      if (quantity === null || expected.has(line.id)) {
        unknown = true;
        continue;
      }
      expected.set(line.id, quantity);
      addQuantity(booked, line.id, quantity);
    }
    if (!warehouseDelivery || !expected.size) continue;
    const transport = outbound.get(delivery.id);
    if (transport && !transport.complete) unknown = true;
    const parcels: DispatchDelivery["shipments"] = [];
    const sentForDelivery = new Map<string, number>();
    const assigned = new Map<string, number>();
    for (const shipment of transport?.shipments ?? []) {
      if (!shipment.validLines) {
        unknown = true;
        continue;
      }
      const positionsForOrder = shipment.lines.filter(({ lineId }) =>
        expected.has(lineId),
      );
      if (!positionsForOrder.length) continue;
      parcels.push({ id: shipment.id, status: shipment.status });
      if (shipment.status === "unknown") unknown = true;
      const handedOver =
        shipment.status === "in_transit" ||
        shipment.status === "out_for_delivery" ||
        shipment.status === "delivered";
      for (const { lineId, quantity } of positionsForOrder) {
        addQuantity(assigned, lineId, quantity);
        if (handedOver) addQuantity(sentForDelivery, lineId, quantity);
      }
    }
    for (const [lineId, quantity] of expected) {
      addQuantity(outboundBooked, lineId, quantity);
      if ((assigned.get(lineId) ?? 0) > quantity) {
        unknown = true;
      } else {
        addQuantity(shipped, lineId, sentForDelivery.get(lineId) ?? 0);
      }
    }
    deliveries.push({ ...ref, shipments: parcels });
  }

  let pending = false;
  let sent = false;
  for (const line of lines) {
    const delivered = comparableQuantity(line, line.delivered);
    const hasBookings = booked.get(line.id) ?? 0;
    const sentQuantity = shipped.get(line.id) ?? 0;
    if (delivered === null || hasBookings !== delivered) unknown = true;
    if ((outboundBooked.get(line.id) ?? 0) > sentQuantity) pending = true;
    if (sentQuantity > 0) sent = true;
  }
  return { deliveries, shipped, pending, sent, unknown };
}

async function orderProjection(tx: DbTx, s: Scope, candidate: Candidate) {
  const scopedLines = await tx.financeSaleLine.findMany({
    where: { ...tenant(s), orderId: candidate.id },
    orderBy: { position: "asc" },
    select: {
      id: true,
      description: true,
      quantity: true,
      reserved: true,
      delivered: true,
      performed: true,
      canceled: true,
      itemId: true,
      setSnapshot: true,
      unitSnapshot: true,
    },
  });
  const lines = scopedLines.filter(physicalLine);
  const hasOutstanding = lines.some(
    (line) => compareSalesQuantities(orderOutstanding(line), 0) > 0,
  );
  const hasDeliveries = lines.some(
    (line) => compareSalesQuantities(line.delivered, 0) > 0,
  );
  const currentReadiness =
    candidate.warehouseDestination &&
    candidate.saleStatus === "open" &&
    hasOutstanding
      ? await readShippingReadiness(tx, s, candidate.id)
      : undefined;
  const warehouseDestination =
    candidate.warehouseDestination &&
    !currentReadiness?.reasons.includes("NOT_WAREHOUSE_SHIPMENT");
  const readiness = warehouseDestination ? currentReadiness : undefined;
  const outstanding = warehouseDestination && hasOutstanding;
  const transport = hasDeliveries
    ? await transportFacts(tx, s, candidate.id, lines, warehouseDestination)
    : undefined;
  const hasTransportWork =
    transport &&
    (transport.deliveries.length ||
      (warehouseDestination && transport.unknown));
  if (!hasTransportWork && (!readiness || readiness.state === "not_applicable"))
    return null;
  const activePick = readiness?.state === "picking";
  const openState =
    readiness?.state === "ready"
      ? readiness.lines.some(
          ({ ready, outstanding }) =>
            compareSalesQuantities(ready, outstanding) < 0,
        )
        ? "partial"
        : "ready"
      : readiness?.state === "picking" || readiness?.state === "blocked"
        ? readiness.state
        : undefined;
  const shipmentState = !transport
    ? "none"
    : transport.unknown
      ? "unknown"
      : transport.sent && (outstanding || transport.pending)
        ? "partial"
        : transport.pending
          ? "pending"
          : transport.sent
            ? "shipped"
            : "unknown";
  const shippingMethod = salesShippingMethod.safeParse(candidate.method);
  const row: SalesDispatchRow = {
    orderId: candidate.id,
    orderReference: candidate.reference,
    customerName: candidate.customer ?? "",
    ...(candidate.sortDay !== "~" && { deliveryDate: candidate.sortDay }),
    ...(shippingMethod.success && { shippingMethod: shippingMethod.data }),
    status:
      activePick || transport?.pending || shipmentState === "unknown"
        ? "processing"
        : shipmentState === "shipped"
          ? "shipped"
          : openState === "ready" || openState === "partial"
            ? openState
            : "blocked",
    reasons: readiness?.reasons ?? [],
    ...(openState && { readiness: openState }),
    activePick,
    shipmentState,
    deliveryCount: transport?.deliveries.length ?? 0,
  };
  return { row, lines, readiness, transport };
}

function canStartDelivery(row: SalesDispatchRow) {
  return (
    row.activePick || row.readiness === "ready" || row.readiness === "partial"
  );
}

async function canWriteDelivery(tx: DbTx, s: Scope) {
  if (!can(s, WRITE)) return false;
  try {
    await reservationStockPositions(tx, s, [], true);
    return true;
  } catch (error) {
    if (error instanceof DomainError && [403, 404, 409].includes(error.status))
      return false;
    throw error;
  }
}

async function pickContinuationBlocker(
  tx: DbTx,
  s: Scope,
  row: SalesDispatchRow,
) {
  if (!row.activePick) return undefined;
  try {
    await readDispatchDeliveryAssistant(tx, s, row.orderId);
  } catch (error) {
    if (
      !(error instanceof DomainError) ||
      ![403, 404, 409, 422].includes(error.status)
    )
      throw error;
    if (error.status === 403 || error.status === 404)
      return "INVENTORY_UNAVAILABLE";
    return (
      salesShippingReadinessReason.safeParse(error.code).data ??
      "SHIPMENT_REVIEW_REQUIRED"
    );
  }
}

function matches(row: SalesDispatchRow, status: DispatchQuery["status"]) {
  if (status === "open") return row.status !== "shipped";
  return row.status === status || row.readiness === status;
}

export async function listDispatchWorkspace(
  tx: DbTx,
  s: Scope,
  raw: unknown,
): Promise<SalesDispatchPage> {
  await requireDispatchWorkspace(tx, s);
  const query = salesDispatchQuery.parse(raw);
  const rows = await candidates(tx, s, query, query.pageSize + 1);
  const stopAt = performance.now() + scanTimeMs;
  const items = [];
  let scanned = 0;
  for (const candidate of rows.slice(0, query.pageSize)) {
    if (scanned > 0 && performance.now() >= stopAt) break;
    const projection = await orderProjection(tx, s, candidate);
    scanned++;
    if (projection && matches(projection.row, query.status))
      items.push(projection.row);
  }
  const last = rows[scanned - 1];
  return {
    items,
    nextCursor:
      last && rows.length > scanned ? `${last.sortDay}:${last.id}` : null,
  };
}

export async function readDispatchWorkspaceOrder(
  tx: DbTx,
  s: Scope,
  orderId: string,
): Promise<SalesDispatchDetail> {
  await requireDispatchWorkspace(tx, s);
  const [candidate] = await candidates(tx, s, {}, 1, [orderId]);
  const projection = candidate ? await orderProjection(tx, s, candidate) : null;
  if (!projection) throw new DomainError("NOT_FOUND", 404);
  const { row, lines, readiness, transport } = projection;
  const readyByLine = new Map(
    readiness?.lines.map(({ lineId, ready }) => [lineId, ready]),
  );
  const pick = row.activePick
    ? await activeOrderPickLock(tx, s, orderId)
    : null;
  const pickedByLine = new Map(
    pick?.lines.map(({ lineId, quantity }) => [lineId, quantity]),
  );
  const mayBook = canStartDelivery(row) && (await canWriteDelivery(tx, s));
  const pickBlocker = mayBook
    ? await pickContinuationBlocker(tx, s, row)
    : undefined;
  return {
    row: pickBlocker
      ? { ...row, reasons: [...new Set([...row.reasons, pickBlocker])] }
      : row,
    ...(pick && { pickId: pick.id }),
    canBookDelivery: mayBook && !pickBlocker,
    lines: lines.map((line) => ({
      lineId: line.id,
      description: line.description,
      unit: warehouseUnit(line)?.unitCode,
      outstanding: orderOutstanding(line),
      reserved: normalizeSalesQuantity(line.reserved),
      delivered: normalizeSalesQuantity(line.delivered),
      ready: readyByLine.get(line.id) ?? 0,
      picked: pickedByLine.get(line.id),
      ...displayShipped(
        line,
        transport?.shipped.get(line.id) ?? 0,
        Boolean(transport?.unknown),
      ),
    })),
    deliveries: transport?.deliveries ?? [],
  };
}

export async function checkDispatchEligibility(
  tx: DbTx,
  s: Scope,
  raw: unknown,
): Promise<SalesDispatchEligibility> {
  await requireDispatchWorkspace(tx, s);
  const { orderIds } = salesDispatchEligibilityInput.parse(raw);
  const rows = await candidates(tx, s, {}, orderIds.length, orderIds);
  const byId = new Map(rows.map((row) => [row.id, row]));
  let mayBook: boolean | undefined;
  const items: SalesDispatchEligibility["items"] = [];
  const stopAt = performance.now() + scanTimeMs;
  for (const orderId of orderIds) {
    if (items.length && performance.now() >= stopAt) break;
    const candidate = byId.get(orderId);
    const projection = candidate
      ? await orderProjection(tx, s, candidate)
      : null;
    if (!projection) {
      items.push({ orderId, action: "unavailable", reasons: [] });
      continue;
    }
    const { row } = projection;
    if (row.status === "shipped") {
      items.push({
        orderId,
        reference: row.orderReference,
        action: "unavailable",
        reasons: ["ORDER_CLOSED"],
      });
      continue;
    }
    const bookable = canStartDelivery(row);
    if (bookable) mayBook ??= await canWriteDelivery(tx, s);
    const pickBlocker = mayBook
      ? await pickContinuationBlocker(tx, s, row)
      : undefined;
    const action = pickBlocker
      ? "blocked"
      : mayBook && row.activePick
        ? "continue-pick"
        : mayBook && bookable
          ? "book"
          : row.status === "processing" && row.deliveryCount > 0
            ? "shipment"
            : !mayBook && (row.activePick || bookable)
              ? "unavailable"
              : "blocked";
    items.push({
      orderId,
      reference: row.orderReference,
      action,
      reasons: pickBlocker
        ? [...new Set([...row.reasons, pickBlocker])]
        : row.reasons,
    });
  }
  return {
    items,
    ...(items.length < orderIds.length && {
      remainingOrderIds: orderIds.slice(items.length),
    }),
  };
}
