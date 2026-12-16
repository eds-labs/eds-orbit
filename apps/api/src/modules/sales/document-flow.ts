import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  compareSalesQuantities,
  normalizeSalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  SalesDocumentFlow,
  SalesDocumentFlowEdge,
  SalesDocumentFlowNode,
  SalesDocumentFlowPosition,
} from "../../../../../packages/schemas/src/sales-document-flow.ts";
import {
  salesLineQuantity,
  salesLineUnitCode,
  salesQuantitySnapshot,
} from "../../../../../packages/schemas/src/sales-line.ts";
import { salesOrderDraftSnapshot } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { DomainError } from "../../shared.ts";
import {
  assertSalesInvoiceCorrectionRead,
  readIssuedDocumentFlowPayments,
} from "../finance/contract.ts";
import {
  deliveryPositionOrderId,
  recordedDeliveryPositions,
} from "./delivery-sources.ts";
import { saleDestination } from "./operations-context.ts";
import {
  canRecordServiceLine,
  requiresServiceProof,
} from "./service-proofs.ts";
import { orderOutstanding } from "./service.ts";

// Read the selected order's documents and one layer of their actual co-sources.
const documentLimit = 32;
const deliveryLimit = 64;
const coSourceOrderLimit = 48;
const positionLimit = 512;
const edgeLimit = 512;
const nodeLimit = 256;
const lineLimit = 100;
const sourceLimit = 25 * deliveryLimit;

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const documentOrder = [{ createdAt: "desc" }, { id: "asc" }] as const;
const isoDate = z.iso.date();
const date = (value: Date) => value.toISOString().slice(0, 10);
const unit = (value: unknown) => salesLineUnitCode.safeParse(value).data;
const nodeKey = ({ kind, id }: Pick<SalesDocumentFlowNode, "kind" | "id">) =>
  `${kind}:${id}` as const;
const uuid = z.uuid().toLowerCase();
const snapshot = z.object({
  destination: z.unknown().optional(),
  lines: z
    .array(
      z.object({
        id: uuid.optional().catch(undefined),
        quantity: salesLineQuantity.optional().catch(undefined),
        unitCode: salesLineUnitCode.optional().catch(undefined),
        unit: salesLineUnitCode.optional().catch(undefined),
        unitSnapshot: salesQuantitySnapshot.optional().catch(undefined),
      }),
    )
    .max(lineLimit),
});
const correctionLine = z.object({
  allocationId: uuid,
  positionId: uuid,
  quantity: salesLineQuantity.optional(),
  unitCode: salesLineUnitCode.optional(),
});
const orderSelect = {
  id: true,
  externalKey: true,
  status: true,
  createdAt: true,
  offerId: true,
  draftSnapshot: true,
  releaseVersion: true,
  releaseSnapshot: true,
  directFulfillment: true,
  destination: true,
} as const satisfies Prisma.FinanceSaleOrderSelect;
const lineSelect = {
  id: true,
  orderId: true,
  sourceOfferLineId: true,
  position: true,
  description: true,
  quantity: true,
  delivered: true,
  reserved: true,
  performed: true,
  canceled: true,
  itemId: true,
  setSnapshot: true,
  unitSnapshot: true,
} as const satisfies Prisma.FinanceSaleLineSelect;
const deliverySelect = {
  id: true,
  externalKey: true,
  deliveredOn: true,
  orderId: true,
  orderRevision: true,
  lines: true,
} as const satisfies Prisma.FinanceDeliverySelect;
const sourceSelect = {
  deliveryId: true,
  orderId: true,
  orderRevision: true,
  orderReference: true,
} as const satisfies Prisma.SalesDeliverySourceSelect;

type Order = Prisma.FinanceSaleOrderGetPayload<{ select: typeof orderSelect }>;
type OrderLine = Prisma.FinanceSaleLineGetPayload<{
  select: typeof lineSelect;
}>;
type Delivery = Prisma.FinanceDeliveryGetPayload<{
  select: typeof deliverySelect;
}>;
type Invoice = {
  id: string;
  number: string;
  financeId: string | null;
  legacyDeliveryId: string | null;
  documentDate: string | null;
};
type Allocation = {
  id: string;
  invoiceId: string;
  invoiceLineId: string;
  orderId: string;
  orderLineId: string;
  orderRevision: number | null;
  deliveryId: string | null;
  quantity: string;
  unitCode: string | null;
};

type OutputLimits = { nodes: number; edges: number; positions: number };

function projectGraph(limits?: OutputLimits) {
  const nodes = new Map<SalesDocumentFlowEdge["from"], SalesDocumentFlowNode>();
  const edges = new Map<string, SalesDocumentFlowEdge>();
  let positions = 0;
  let partial = false;
  function bounded<T>(rows: readonly T[], limit: number) {
    if (rows.length <= limit) return rows;
    partial = true;
    return rows.slice(0, limit);
  }
  function add(node: SalesDocumentFlowNode) {
    const key = nodeKey(node);
    if (nodes.has(key)) return;
    if (nodes.size === nodeLimit) {
      partial = true;
      return;
    }
    nodes.set(key, node);
  }
  function connect(
    source: Pick<SalesDocumentFlowNode, "kind" | "id">,
    target: Pick<SalesDocumentFlowNode, "kind" | "id">,
    position?: SalesDocumentFlowPosition,
  ) {
    const from = nodeKey(source);
    const to = nodeKey(target);
    if (!nodes.has(from) || !nodes.has(to)) return;
    const key = `${from}>${to}`;
    const edge = edges.get(key) ?? { from, to, positions: [] };
    if (!edges.has(key) && edges.size === edgeLimit) {
      partial = true;
      return;
    }
    if (position) {
      if (positions === positionLimit) partial = true;
      else {
        positions += 1;
        edge.positions.push(position);
      }
    }
    edges.set(key, edge);
  }
  function result(
    orderId: string,
    deliveryStatus: SalesDocumentFlow["deliveryStatus"],
    lineId?: string,
  ): SalesDocumentFlow {
    // Drop nodes that were disconnected while limiting their authorized source rows.
    const root = nodeKey({ kind: "order", id: orderId });
    const connected = new Set([root]);
    const queue = [root];
    const spanningEdges = new Set<SalesDocumentFlowEdge>();
    const byNode = new Map<string, SalesDocumentFlowEdge[]>();
    for (const edge of edges.values()) {
      for (const key of [edge.from, edge.to]) {
        const adjacent = byNode.get(key) ?? [];
        adjacent.push(edge);
        byNode.set(key, adjacent);
      }
    }
    for (const key of queue) {
      for (const edge of byNode.get(key) ?? []) {
        const neighbor = edge.from === key ? edge.to : edge.from;
        if (connected.has(neighbor)) continue;
        if (
          limits &&
          (connected.size >= limits.nodes || spanningEdges.size >= limits.edges)
        ) {
          partial = true;
          continue;
        }
        connected.add(neighbor);
        queue.push(neighbor);
        spanningEdges.add(edge);
      }
    }
    const reachableEdges = [...edges.values()].filter(
      ({ from, to }) => connected.has(from) && connected.has(to),
    );
    // Keep the spanning edges so the narrower result still connects every
    // returned document to the requested order, even after cutting cycles.
    if (limits && reachableEdges.length > limits.edges) {
      partial = true;
      for (const edge of reachableEdges) {
        if (spanningEdges.size === limits.edges) break;
        spanningEdges.add(edge);
      }
    }
    const selected =
      limits && reachableEdges.length > limits.edges
        ? reachableEdges.filter((edge) => spanningEdges.has(edge))
        : reachableEdges;
    let positionsLeft = limits?.positions ?? positionLimit;
    const linked = selected.map((edge) => {
      const retained = edge.positions.slice(0, positionsLeft);
      positionsLeft -= retained.length;
      if (retained.length < edge.positions.length) partial = true;
      return { ...edge, positions: retained };
    });
    return {
      nodes: [...nodes].flatMap(([key, node]) =>
        connected.has(key) ? [node] : [],
      ),
      edges: linked,
      partial,
      deliveryStatus,
      lineId,
    };
  }
  return {
    add,
    connect,
    bounded,
    result,
    markPartial: () => {
      partial = true;
    },
  };
}

async function rootDeliveryIds(
  tx: DbTx,
  s: Scope,
  orderId: string,
  lineId?: string,
) {
  // A consolidated delivery needs a matching retained source; a legacy one
  // can use the order on its header when it has no consolidated source rows.
  return tx.$queryRaw<{ id: string }[]>`
    WITH sources AS (
      SELECT source."deliveryId" AS id
      FROM "SalesDeliverySource" source
      WHERE source."workspaceId" = ${s.workspaceId}::uuid
        AND source."projectId" = ${s.projectId}::uuid
        AND source."orderId" = ${orderId}::uuid
      UNION ALL
      SELECT legacy.id
      FROM "FinanceDelivery" legacy
      WHERE legacy."workspaceId" = ${s.workspaceId}::uuid
        AND legacy."projectId" = ${s.projectId}::uuid
        AND legacy."orderId" = ${orderId}::uuid
        AND NOT EXISTS (
          SELECT 1 FROM "SalesDeliverySource" source
          WHERE (source."workspaceId", source."projectId", source."deliveryId") =
                (legacy."workspaceId", legacy."projectId", legacy.id)
        )
    )
    SELECT delivery.id
    FROM sources JOIN "FinanceDelivery" delivery ON delivery.id = sources.id
    WHERE delivery."workspaceId" = ${s.workspaceId}::uuid
      AND delivery."projectId" = ${s.projectId}::uuid
      ${
        lineId
          ? Prisma.sql`AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(delivery.lines) = 'array' THEN delivery.lines ELSE '[]'::jsonb END
        ) AS position(value)
        WHERE lower(position.value->>'lineId') = ${lineId}
          AND COALESCE(lower(position.value->>'orderId'), delivery."orderId"::text) = ${orderId}
      )`
          : Prisma.empty
      }
    ORDER BY delivery."createdAt" DESC, delivery.id
    LIMIT ${documentLimit + 1}
  `;
}

async function invoicesFor(
  tx: DbTx,
  s: Scope,
  orderId: string,
  deliveryIds: string[],
  lineId?: string,
) {
  return tx.$queryRaw<Invoice[]>`
    WITH exact AS (
      SELECT DISTINCT allocation."invoiceId"
      FROM "SalesInvoiceAllocation" allocation
      WHERE allocation."workspaceId" = ${s.workspaceId}::uuid
        AND allocation."projectId" = ${s.projectId}::uuid
        AND allocation."orderId" = ${orderId}::uuid
        ${lineId ? Prisma.sql`AND allocation."orderLineId" = ${lineId}::uuid` : Prisma.empty}
    ), document_ids AS (
      SELECT "invoiceId" AS id, NULL::uuid AS "legacyDeliveryId" FROM exact
      ${
        lineId || !deliveryIds.length
          ? Prisma.empty
          : Prisma.sql`
        UNION ALL
        SELECT legacy.id, legacy."deliveryId" FROM "FinanceIssuedInvoice" legacy
        WHERE legacy."workspaceId" = ${s.workspaceId}::uuid
          AND legacy."projectId" = ${s.projectId}::uuid
          AND legacy."deliveryId" = ANY(${deliveryIds}::uuid[])
          AND NOT EXISTS (
            SELECT 1 FROM "SalesInvoiceAllocation" allocation
            WHERE (allocation."workspaceId", allocation."projectId", allocation."invoiceId") =
                  (legacy."workspaceId", legacy."projectId", legacy.id)
          )
      `
      }
    )
    SELECT issued.id, issued.number, issued."invoiceId" AS "financeId",
           issued.snapshot->>'issueDate' AS "documentDate", document_ids."legacyDeliveryId"
    FROM document_ids JOIN "FinanceIssuedInvoice" issued ON issued.id = document_ids.id
    WHERE issued."workspaceId" = ${s.workspaceId}::uuid
      AND issued."projectId" = ${s.projectId}::uuid
    ORDER BY issued."createdAt" DESC, issued.id
    LIMIT ${documentLimit + 1}
  `;
}

async function invoiceAllocations(
  tx: DbTx,
  s: Scope,
  invoiceIds: string[],
  orderId: string,
  lineId?: string,
) {
  if (!invoiceIds.length) return [];
  return tx.$queryRaw<Allocation[]>`
    SELECT id, "invoiceId", "invoiceLineId", "orderId", "orderLineId",
           "orderRevision", "deliveryId", quantity::text, "unitCode"
    FROM "SalesInvoiceAllocation"
    WHERE "workspaceId" = ${s.workspaceId}::uuid AND "projectId" = ${s.projectId}::uuid
      AND "invoiceId" = ANY(${invoiceIds}::uuid[])
      ${
        lineId
          ? Prisma.sql`
        AND "orderId" = ${orderId}::uuid AND "orderLineId" = ${lineId}::uuid
      `
          : Prisma.empty
      }
    ORDER BY ("orderId" = ${orderId}::uuid) DESC, "invoiceId", "invoiceLineId", id
    LIMIT ${positionLimit + 1}
  `;
}

type Correction = {
  id: string;
  originalInvoiceId: string;
  customerCreditInvoiceId: string | null;
  number: string;
  issueDate: Date;
  lines: unknown;
};

async function invoiceCorrections(
  tx: DbTx,
  s: Scope,
  invoiceIds: string[],
  lineAllocations?: string[],
): Promise<Correction[]> {
  if (!invoiceIds.length || lineAllocations?.length === 0) return [];
  try {
    await assertSalesInvoiceCorrectionRead(tx, s);
  } catch (error) {
    if (error instanceof DomainError && [403, 404, 409].includes(error.status))
      return [];
    throw error;
  }
  return tx.$queryRaw<Correction[]>`
    SELECT id, "originalInvoiceId", "customerCreditInvoiceId", number, "issueDate", lines
    FROM "SalesInvoiceCorrection" correction
    WHERE "workspaceId" = ${s.workspaceId}::uuid AND "projectId" = ${s.projectId}::uuid
      AND "originalInvoiceId" = ANY(${invoiceIds}::uuid[])
      ${
        lineAllocations
          ? Prisma.sql`AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(correction.lines) = 'array' THEN correction.lines ELSE '[]'::jsonb END
        ) AS position(value)
        WHERE lower(position.value->>'allocationId') = ANY(${lineAllocations}::text[])
      )`
          : Prisma.empty
      }
    ORDER BY "createdAt" DESC, id
    LIMIT ${documentLimit + 1}
  `;
}

function orderNode(order: Order): SalesDocumentFlowNode {
  return {
    kind: "order",
    id: order.id,
    reference: order.externalKey,
    documentDate: date(order.createdAt),
    state: order.status,
  };
}

function positionOf(
  line: OrderLine,
  extra: Omit<SalesDocumentFlowPosition, "orderId" | "orderLineId">,
): SalesDocumentFlowPosition {
  return {
    orderId: line.orderId,
    orderLineId: line.id,
    position: line.position >= 0 ? line.position + 1 : undefined,
    description: line.description,
    ...extra,
  };
}

function deliveryStatus(
  order: Order,
  lines: readonly OrderLine[],
  frozen: z.output<typeof snapshot> | undefined,
): SalesDocumentFlow["deliveryStatus"] {
  const serviceDestination =
    saleDestination.safeParse(order.destination ?? frozen?.destination).data
      ?.kind === "service";
  const physical = order.directFulfillment
    ? lines
    : lines.filter((line) => {
        const original = frozen?.lines[line.position];
        const sourceUnit =
          original?.unitCode ??
          original?.unitSnapshot?.unitCode ??
          original?.unit;
        return !requiresServiceProof(
          line.performed,
          canRecordServiceLine(line, sourceUnit),
          serviceDestination,
        );
      });
  if (!physical.length) return "not_applicable";
  if (
    !physical.some(({ delivered }) => compareSalesQuantities(delivered, 0) > 0)
  )
    return "not_delivered";
  return physical.some(
    (line) => compareSalesQuantities(orderOutstanding(line), 0) > 0,
  )
    ? "partially_delivered"
    : "delivered";
}

function deliveryPositions(
  delivery: Delivery,
  sources: Prisma.SalesDeliverySourceGetPayload<{
    select: typeof sourceSelect;
  }>[],
) {
  const positions = recordedDeliveryPositions
    .max(lineLimit)
    .safeParse(delivery.lines);
  if (!positions.success) return [];
  return positions.data.flatMap((position) => {
    const orderId = deliveryPositionOrderId(position, delivery, sources);
    if (!orderId) return [];
    const source = sources.find((record) => record.orderId === orderId);
    return [
      {
        ...position,
        orderId,
        orderRevision: source ? source.orderRevision : delivery.orderRevision,
      },
    ];
  });
}

function groupBy<T>(rows: Iterable<T>, identity: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = identity(row);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return groups;
}

function unique<T>(values: readonly T[]) {
  return [...new Set(values)];
}

/** Project existing, project-scoped sources after the caller authorizes Sales read. */
export async function readSalesDocumentFlow(
  tx: DbTx,
  s: Scope,
  orderId: string,
  lineId?: string,
  options: {
    includeFinance?: boolean;
    limits?: OutputLimits;
  } = {},
): Promise<SalesDocumentFlow> {
  const includeFinance = options.includeFinance !== false;
  const scope = tenant(s);
  const order = await tx.financeSaleOrder.findFirst({
    where: { ...scope, id: orderId },
    select: orderSelect,
  });
  if (!order) throw new DomainError("NOT_FOUND", 404);
  const graph = projectGraph(options.limits);
  graph.add(orderNode(order));
  if (order.status === "draft") {
    const draft = salesOrderDraftSnapshot.safeParse(order.draftSnapshot);
    if (lineId && !draft.data?.lines.some(({ id }) => id === lineId))
      throw new DomainError("NOT_FOUND", 404);
    return graph.result(orderId, "not_applicable", lineId);
  }
  const rootLines = graph.bounded(
    await tx.financeSaleLine.findMany({
      where: { ...scope, orderId, id: lineId },
      select: lineSelect,
      orderBy: [{ position: "asc" }, { id: "asc" }],
      take: lineLimit + 1,
    }),
    lineLimit,
  );
  if (lineId && !rootLines.length) throw new DomainError("NOT_FOUND", 404);
  const rootDeliveries = graph
    .bounded(await rootDeliveryIds(tx, s, orderId, lineId), documentLimit)
    .map(({ id }) => id);
  const invoices = graph.bounded(
    await invoicesFor(tx, s, orderId, rootDeliveries, lineId),
    documentLimit,
  );
  const invoiceIds = invoices.map(({ id }) => id);
  const allocations = graph.bounded(
    await invoiceAllocations(tx, s, invoiceIds, orderId, lineId),
    positionLimit,
  );
  const deliveryIds = graph.bounded(
    unique([
      ...rootDeliveries,
      ...allocations.flatMap(({ deliveryId }) =>
        deliveryId ? [deliveryId] : [],
      ),
    ]),
    deliveryLimit,
  );
  const deliveries = await tx.financeDelivery.findMany({
    where: { ...scope, id: { in: [...deliveryIds] } },
    orderBy: [...documentOrder],
    select: deliverySelect,
    take: deliveryLimit,
  });
  const salesSources = await tx.salesDeliverySource.findMany({
    where: { ...scope, deliveryId: { in: [...deliveryIds] } },
    orderBy: [{ deliveryId: "asc" }, { orderId: "asc" }],
    select: sourceSelect,
    take: sourceLimit + 1,
  });
  // Each persisted consolidated delivery has at most 25 source orders. If
  // malformed legacy data breaks that invariant, omit ambiguous bindings.
  const sourceProjectionComplete = salesSources.length <= sourceLimit;
  if (!sourceProjectionComplete) graph.markPartial();
  const sourcesByDelivery = groupBy(
    salesSources.slice(0, sourceLimit),
    ({ deliveryId }) => deliveryId,
  );
  const deliveryRows = deliveries.map((delivery) => {
    const sources = sourcesByDelivery.get(delivery.id) ?? [];
    const positions = sourceProjectionComplete
      ? deliveryPositions(delivery, sources)
      : [];
    return { delivery, sources, positions };
  });
  const visibleOrderIds = unique([
    ...allocations.map(({ orderId }) => orderId),
    ...deliveryRows.flatMap(({ delivery, sources }) =>
      sources.length
        ? sources.map(({ orderId }) => orderId)
        : [delivery.orderId],
    ),
  ]).filter((id) => !lineId && id !== orderId);
  const otherOrders = await tx.financeSaleOrder.findMany({
    where: {
      ...scope,
      id: { in: [...graph.bounded(visibleOrderIds, coSourceOrderLimit)] },
    },
    select: orderSelect,
    orderBy: [...documentOrder],
    take: coSourceOrderLimit,
  });
  const orders = [order, ...otherOrders];
  const knownLines = new Map(rootLines.map((row) => [row.id, row]));
  if (!lineId && otherOrders.length) {
    const otherLineIds = graph.bounded(
      unique([
        ...allocations.flatMap((row) =>
          row.orderId !== orderId ? [row.orderLineId] : [],
        ),
        ...deliveryRows.flatMap(({ positions }) =>
          positions.flatMap((position) =>
            position.orderId !== orderId ? [position.lineId] : [],
          ),
        ),
      ]),
      positionLimit,
    );
    const otherLines = await tx.financeSaleLine.findMany({
      where: {
        ...scope,
        id: { in: [...otherLineIds] },
        orderId: { in: otherOrders.map(({ id }) => id) },
      },
      select: lineSelect,
      orderBy: [{ orderId: "asc" }, { position: "asc" }, { id: "asc" }],
      take: positionLimit,
    });
    for (const line of otherLines) knownLines.set(line.id, line);
  }

  const offers = await tx.financeSaleOffer.findMany({
    where: {
      ...scope,
      id: { in: orders.flatMap(({ offerId }) => (offerId ? [offerId] : [])) },
    },
    select: {
      id: true,
      externalKey: true,
      createdAt: true,
      revision: true,
      acceptedAt: true,
      snapshot: true,
    },
    orderBy: [...documentOrder],
    take: nodeLimit,
  });
  const offersById = new Map(offers.map((offer) => [offer.id, offer]));
  const frozenByOrder = new Map(
    orders.map((row) => [
      row.id,
      snapshot.safeParse(
        row.offerId
          ? offersById.get(row.offerId)?.snapshot
          : row.releaseSnapshot,
      ).data,
    ]),
  );
  const orderLines = groupBy(knownLines.values(), ({ orderId }) => orderId);
  for (const row of orders) {
    const node = orderNode(row);
    graph.add(node);
    const offer = row.offerId ? offersById.get(row.offerId) : undefined;
    if (!offer) continue;
    const originalLines = new Map(
      frozenByOrder
        .get(row.id)
        ?.lines.map((original) => [original.id, original]),
    );
    const links = (orderLines.get(row.id) ?? []).flatMap((line) => {
      const original = line.sourceOfferLineId
        ? originalLines.get(line.sourceOfferLineId)
        : undefined;
      return original?.id
        ? [
            {
              line,
              fromLineId: original.id,
              quantity: original.quantity,
              unitCode:
                original.unitCode ??
                original.unitSnapshot?.unitCode ??
                original.unit,
            },
          ]
        : [];
    });
    if (lineId && !links.length) continue;
    const offerNode: SalesDocumentFlowNode = {
      kind: "offer",
      id: offer.id,
      reference: offer.externalKey,
      documentDate: date(offer.createdAt),
      revision: offer.revision,
      state: offer.acceptedAt ? "accepted" : undefined,
    };
    graph.add(offerNode);
    if (!links.length) graph.connect(offerNode, node);
    for (const { line, ...source } of links)
      graph.connect(
        offerNode,
        node,
        positionOf(line, {
          ...source,
          toLineId: line.id,
          orderRevision: row.releaseVersion ?? 1,
          sourceRevision: offer.revision,
          targetRevision: row.releaseVersion ?? 1,
        }),
      );
  }

  for (const { delivery, sources, positions } of deliveryRows) {
    const node: SalesDocumentFlowNode = {
      kind: "delivery",
      id: delivery.id,
      reference: delivery.externalKey,
      documentDate: date(delivery.deliveredOn),
      state: "posted",
    };
    const exact = positions.flatMap((position) => {
      const line = knownLines.get(position.lineId);
      return line?.orderId === position.orderId ? [{ position, line }] : [];
    });
    if (lineId && !exact.length) continue;
    graph.add(node);
    if (!lineId && sourceProjectionComplete) {
      const sourceIds = sources.length
        ? sources.map((source) => source.orderId)
        : [delivery.orderId];
      const positionOrderIds = new Set(
        exact.map(({ position }) => position.orderId),
      );
      for (const sourceId of sourceIds) {
        if (!positionOrderIds.has(sourceId))
          graph.connect({ kind: "order", id: sourceId }, node);
      }
    }
    for (const { position, line } of exact) {
      const frozen = frozenByOrder.get(line.orderId)?.lines[line.position];
      const unitCode =
        unit(position.unit) ??
        salesQuantitySnapshot.safeParse(line.unitSnapshot).data?.unitCode ??
        frozen?.unitCode ??
        frozen?.unitSnapshot?.unitCode ??
        frozen?.unit;
      graph.connect(
        { kind: "order", id: line.orderId },
        node,
        positionOf(line, {
          fromLineId: line.id,
          toLineId: line.id,
          quantity: position.quantity,
          unitCode,
          orderRevision: position.orderRevision ?? undefined,
        }),
      );
    }
  }

  const allocationsByInvoice = groupBy(
    allocations,
    ({ invoiceId }) => invoiceId,
  );
  const allocationsById = new Map(allocations.map((row) => [row.id, row]));
  const postingNodes = new Map<string, SalesDocumentFlowNode[]>();
  function posting(financeId: string | null, node: SalesDocumentFlowNode) {
    if (!includeFinance || !financeId) return;
    const owners = postingNodes.get(financeId) ?? [];
    owners.push(node);
    postingNodes.set(financeId, owners);
  }

  for (const invoice of invoices) {
    const node: SalesDocumentFlowNode = {
      kind: "invoice",
      id: invoice.id,
      reference: invoice.number,
      documentDate: isoDate.safeParse(invoice.documentDate).data,
      state: "issued",
    };
    graph.add(node);
    posting(invoice.financeId, node);
    if (invoice.legacyDeliveryId)
      graph.connect({ kind: "delivery", id: invoice.legacyDeliveryId }, node);
    for (const allocation of allocationsByInvoice.get(invoice.id) ?? []) {
      const line = knownLines.get(allocation.orderLineId);
      if (!line || line.orderId !== allocation.orderId) continue;
      graph.connect(
        allocation.deliveryId
          ? { kind: "delivery", id: allocation.deliveryId }
          : { kind: "order", id: allocation.orderId },
        node,
        positionOf(line, {
          fromLineId: line.id,
          toLineId: allocation.invoiceLineId,
          allocationId: allocation.id,
          quantity: normalizeSalesQuantity(allocation.quantity),
          unitCode: unit(allocation.unitCode),
          orderRevision: allocation.orderRevision ?? undefined,
        }),
      );
    }
  }

  const corrections = includeFinance
    ? graph.bounded(
        await invoiceCorrections(
          tx,
          s,
          invoiceIds,
          lineId ? [...allocationsById.keys()] : undefined,
        ),
        documentLimit,
      )
    : [];
  for (const correction of corrections) {
    const original = {
      kind: "invoice",
      id: correction.originalInvoiceId,
    } as const;
    const node: SalesDocumentFlowNode = {
      kind: "correction",
      id: correction.id,
      reference: correction.number,
      documentDate: date(correction.issueDate),
      state: "issued",
      originalInvoiceId: correction.originalInvoiceId,
    };
    const lines =
      z.array(correctionLine).max(lineLimit).safeParse(correction.lines).data ??
      [];
    const exact = lines.flatMap((row) => {
      const allocation = allocationsById.get(row.allocationId);
      if (!allocation || allocation.invoiceId !== correction.originalInvoiceId)
        return [];
      const line = knownLines.get(allocation.orderLineId);
      return line?.orderId === allocation.orderId
        ? [{ row, allocation, line }]
        : [];
    });
    if (lineId && !exact.length) continue;
    graph.add(node);
    posting(correction.customerCreditInvoiceId, node);
    if (!exact.length) graph.connect(original, node);
    for (const { row, allocation, line } of exact)
      graph.connect(
        original,
        node,
        positionOf(line, {
          fromLineId: allocation.invoiceLineId,
          toLineId: row.positionId,
          allocationId: allocation.id,
          quantity: row.quantity,
          unitCode: row.unitCode ?? unit(allocation.unitCode),
          orderRevision: allocation.orderRevision ?? undefined,
        }),
      );
  }

  if (includeFinance && !lineId) {
    // Payments are allocated to whole invoices. A position view never assigns
    // a payment to positions without a Finance-owned position allocation.
    const { payments, partial } = await readIssuedDocumentFlowPayments(tx, s, [
      ...postingNodes.keys(),
    ]);
    if (partial) graph.markPartial();
    for (const payment of payments) {
      const node: SalesDocumentFlowNode = {
        kind: "payment",
        id: payment.paymentId,
        reference: payment.reference,
        documentDate: payment.documentDate,
        state: payment.state,
        paymentEntryId: payment.entryId,
      };
      graph.add(node);
      for (const source of postingNodes.get(payment.financeInvoiceId) ?? [])
        graph.connect(source, node);
    }
  }
  return graph.result(
    orderId,
    deliveryStatus(order, rootLines, frozenByOrder.get(orderId)),
    lineId,
  );
}
