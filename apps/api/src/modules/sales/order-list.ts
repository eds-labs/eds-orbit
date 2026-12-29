import { reservationSummaries } from "./reservation-bindings.ts";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesOrderListQuery,
  type SalesOrderList,
  type SalesOrderListItem,
  type SalesOrderSort,
  type SalesOrderWorkGroup,
} from "../../../../../packages/schemas/src/sales-order-list.ts";
import { companyIdentityForPartner } from "../crm/contract.ts";
import {
  readIssuedPaymentStates,
  type IssuedPaymentState,
} from "../finance/contract.ts";
import { salesStockIndicators } from "../inventory/contract.ts";
import { salesShipmentStatus } from "../logistics/contract.ts";
import {
  advanceReview,
  orderNet,
  orderShipments,
  orderStock,
  orderStockColumns,
  type PageAmounts,
} from "./order-list-operations.ts";
import { DomainError } from "../../shared.ts";
import { serviceProofTimeUnitCodes } from "./service-proofs.ts";
import { releasedOrderLegacyDraftReference } from "./order-reference.ts";

type OrderRow = Omit<
  SalesOrderListItem,
  | "createdAt"
  | "draftReference"
  | "orderValue"
  | "releaseStatus"
  | "deliveryStatus"
  | "invoiceStatus"
  | "paymentStatus"
> & {
  createdAt: Date;
  draftReference: string | null;
  offerAccepted: boolean;
  explicitlyReleased: boolean;
  directFulfillment: boolean;
  serviceDestination: boolean;
} & PageAmounts;

type DeliverySummary = {
  deliveredCount: number;
  invoicedDeliveryCount: number;
  issuedCount: number;
  payableCount: number;
  invoiceIds: string[];
};

type PageRow = DeliverySummary & {
  counts: SalesOrderList["counts"];
  groupCounts: SalesOrderList["groupCounts"];
  hasOutstanding: boolean;
  partiallyDelivered: boolean;
  serviceUnbilled: boolean;
} & (OrderRow | { [Property in keyof OrderRow]: null });

const sortColumns = {
  orderNumber: Prisma.sql`lower("orderNumber")`,
  customerName: Prisma.sql`lower("customerName")`,
  createdAt: Prisma.sql`"createdAt"`,
  orderStatus: Prisma.sql`"orderStatus"`,
  deliveryDate: Prisma.sql`"deliveryDate"`,
} satisfies Record<SalesOrderSort, Prisma.Sql>;

const workGroupMatch = {
  awaiting_delivery: Prisma.sql`"awaitingDelivery"`,
  partially_delivered: Prisma.sql`"partiallyDelivered"`,
  awaiting_invoice: Prisma.sql`"awaitingInvoice"`,
  missing_stock: Prisma.sql`availability='missing_stock'`,
  deliverable: Prisma.sql`deliverable`,
  clarification: Prisma.sql`clarification IS NOT NULL AND clarification <> 'unavailable'`,
} satisfies Record<SalesOrderWorkGroup, Prisma.Sql>;

const emptyCounts = { all: 0, open: 0, closed: 0, draft: 0 };
const emptyGroupCounts = {
  awaiting_delivery: 0,
  partially_delivered: 0,
  awaiting_invoice: 0,
  missing_stock: null,
  deliverable: null,
  clarification: 0,
} satisfies SalesOrderList["groupCounts"];

const customerName = Prisma.sql`
  CASE
    WHEN sale.status = 'draft' THEN sale."draftSnapshot" ->> 'customerName'
    WHEN sale."releaseVersion" IS NOT NULL
      AND jsonb_typeof(sale."releaseSnapshot" #> '{recipient,name}') = 'string'
      THEN NULLIF(sale."releaseSnapshot" #>> '{recipient,name}', '')
    WHEN jsonb_typeof(offer.snapshot #> '{recipient,name}') = 'string'
      THEN NULLIF(offer.snapshot #>> '{recipient,name}', '')
  END`;

function matchingOrders(
  s: Scope,
  q: string | undefined,
  customerId: string | undefined,
  companyId: string | null,
) {
  // Treat percent, underscore and backslash as literal characters in search.
  const text = q ? "%" + q.replace(/[\\%_]/gu, "\\$&") + "%" : null;
  const customerFilter = customerId
    ? Prisma.sql`AND (
        sale."draftPartnerId" = ${customerId}::uuid
        OR sale."releaseSnapshot" ->> 'partnerId' = ${customerId.toLowerCase()}
        ${companyId ? Prisma.sql`OR offer."companyId" = ${companyId}::uuid` : Prisma.empty}
      )`
    : Prisma.empty;
  return Prisma.sql`
    SELECT sale.id, sale."externalKey" AS "orderNumber",
           CASE WHEN sale.status = 'draft' THEN sale."draftReference" END AS "draftReference",
           ${customerName} AS "customerName", sale."createdAt",
           sale.status AS "orderStatus", (offer."acceptedAt" IS NOT NULL) AS "offerAccepted",
           (sale."releaseVersion" IS NOT NULL) AS "explicitlyReleased",
           sale."directFulfillment",
           sale."immediateSale",
           CASE WHEN sale."immediateSale" THEN 'direct_sale'
                WHEN offer.id IS NOT NULL THEN 'offer'
                WHEN sale."noChargeReplacement" THEN 'replacement'
                WHEN sale."draftRequestId" IS NOT NULL OR sale.status='draft' THEN 'order_draft'
                ELSE 'unavailable' END AS source,
           CASE WHEN sale.status='draft' THEN sale."draftSnapshot"
                WHEN sale."releaseVersion" IS NOT NULL THEN sale."releaseSnapshot"
                ELSE offer.snapshot END AS document,
           COALESCE(
             sale.destination->>'kind',
             sale."releaseSnapshot"#>>'{destination,kind}',
             offer.snapshot#>>'{destination,kind}',
             ''
           ) = 'service' AS "serviceDestination"
    FROM "FinanceSaleOrder" sale
    LEFT JOIN "FinanceSaleOffer" offer
      ON (offer."workspaceId", offer."projectId", offer.id) =
         (sale."workspaceId", sale."projectId", sale."offerId")
    WHERE sale."workspaceId" = ${s.workspaceId}::uuid
      AND sale."projectId" = ${s.projectId}::uuid
      AND (offer.id IS NOT NULL OR sale.status = 'draft' OR sale."releaseVersion" IS NOT NULL)
      ${customerFilter}
      ${
        text
          ? Prisma.sql`AND (
        sale."externalKey" ILIKE ${text}
        OR sale."draftReference" ILIKE ${text}
        OR ${releasedOrderLegacyDraftReference} ILIKE ${text}
        OR ${customerName} ILIKE ${text}
        OR EXISTS (
          SELECT 1 FROM "FinanceSaleLine" line
          WHERE (line."workspaceId", line."projectId", line."orderId") =
                (sale."workspaceId", sale."projectId", sale.id)
            AND (line.description ILIKE ${text} OR line."articleName" ILIKE ${text})
        )
        OR (sale.status = 'draft' AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(sale."draftSnapshot" -> 'lines') = 'array'
              THEN sale."draftSnapshot" -> 'lines' ELSE '[]'::jsonb END
          ) AS draft_line(value)
          WHERE draft_line.value ->> 'description' ILIKE ${text}
        ))
      )`
          : Prisma.empty
      }
  `;
}

async function orderCompanyId(
  tx: DbTx,
  s: Scope,
  customerId: string | undefined,
) {
  if (!customerId) return null;
  try {
    return (await companyIdentityForPartner(tx, s, customerId)).id;
  } catch (error) {
    if (error instanceof DomainError && error.status === 404) return null;
    throw error;
  }
}

function paymentStatus(
  delivery: DeliverySummary,
  states: Map<string, IssuedPaymentState> | null,
): SalesOrderListItem["paymentStatus"] {
  if (!delivery.issuedCount) return "not_invoiced";
  if (!delivery.payableCount) return "not_required";
  if (!states) return "unavailable";
  if (delivery.invoiceIds.length !== delivery.payableCount) return "not_posted";
  const values = delivery.invoiceIds.map((id) => states.get(id));
  if (values.some((value) => !value)) return "unavailable";
  if (values.every((value) => value === "settled")) return "settled";
  if (values.every((value) => value === "open")) return "open";
  return "partially_paid";
}

/** Classify the complete scoped order set before paging or reading Finance states. */
export async function listSalesOrders(
  tx: DbTx,
  s: Scope,
  raw: unknown,
  options: { webProjection?: boolean } = {},
): Promise<SalesOrderList> {
  const webProjection = options.webProjection !== false;
  const {
    q,
    customerId,
    orderStatus,
    workGroup,
    sort,
    direction,
    page,
    pageSize,
  } = salesOrderListQuery.parse(raw);
  const companyId = await orderCompanyId(tx, s, customerId);
  const stock = webProjection ? await salesStockIndicators(tx, s) : null;
  const shipments = webProjection ? await salesShipmentStatus(tx, s) : null;
  const statusFilter = orderStatus
    ? Prisma.sql`"orderStatus" = ${orderStatus}`
    : Prisma.sql`TRUE`;
  const groupFilter = workGroup ? workGroupMatch[workGroup] : Prisma.sql`TRUE`;
  const orderDirection =
    direction === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const sortColumn =
    webProjection && sort === "orderNumber"
      ? Prisma.sql`lower(coalesce("draftReference", "orderNumber"))`
      : sortColumns[sort];
  const orderSequence = Prisma.sql`${sortColumn} ${orderDirection} NULLS LAST, id`;
  const offset = (page - 1) * pageSize;
  // Facets and page membership share one statement snapshot of Sales-owned facts.
  const rows = await tx.$queryRaw<PageRow[]>`
    WITH sources AS (${matchingOrders(s, q, customerId, companyId)}),
    matching AS (
      SELECT sources.id, "orderNumber","draftReference","customerName","createdAt","orderStatus","offerAccepted",
             "explicitlyReleased","directFulfillment","immediateSale","serviceDestination",source,
             document->>'currency' AS currency,
             CASE WHEN "orderStatus"='draft' AND ${webProjection} THEN document END AS draft,
             CASE WHEN document->>'promisedDeliveryOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                    AND pg_input_is_valid(document->>'promisedDeliveryOn','date')
                  THEN document->>'promisedDeliveryOn' END AS "deliveryDate"
      FROM sources
    ),
    line_state AS (
      SELECT line.id, ${orderStockColumns},
        line."itemId" IS NULL AND line."setSnapshot" IS NULL
          AND line.reserved = 0 AND line.delivered = 0
          AND (
            line.performed > 0 OR (
              nullif(line."unitSnapshot"->>'unitCode', '') IS NOT NULL
              AND line."unitSnapshot"->>'baseQuantity' IS NULL
              AND (
                matching."serviceDestination" OR
                lower(line."unitSnapshot"->>'unitCode') IN (${Prisma.join(serviceProofTimeUnitCodes)})
              )
            )
          ) AS service
      FROM "FinanceSaleLine" line
      JOIN matching ON matching.id = line."orderId"
      WHERE line."workspaceId" = ${s.workspaceId}::uuid
        AND line."projectId" = ${s.projectId}::uuid
    ),
    line_totals AS (
      SELECT "orderId", bool_or(pending) AS outstanding,
             bool_or(pending AND NOT service) AS warehouse,
             bool_or(pending AND NOT service AND NOT physical) AS "unlinkedDemand",
             bool_and(service) AS "serviceOnly",
             CASE WHEN bool_or(effective>0) THEN jsonb_build_object(
               'totalLines', count(*) FILTER (WHERE effective>0),
               'completeLines', count(*) FILTER (WHERE effective>0 AND NOT pending),
               'partialLines', count(*) FILTER (WHERE pending AND done>0)
             ) END AS fulfillment
      FROM line_state GROUP BY "orderId"
    ),
    service_unbilled AS (
      SELECT DISTINCT proof."orderId"
      FROM "SalesServiceProof" proof
      JOIN matching ON matching.id = proof."orderId"
      WHERE proof."workspaceId" = ${s.workspaceId}::uuid
        AND proof."projectId" = ${s.projectId}::uuid
        AND proof.quantity > (
          SELECT coalesce(sum(allocation.quantity), 0)
          FROM "SalesInvoiceAllocation" allocation
          WHERE (allocation."workspaceId", allocation."projectId", allocation."serviceProofId") =
                (proof."workspaceId", proof."projectId", proof.id)
        )
    ),
    delivery_references AS (
      SELECT delivery.id, delivery."orderId"
      FROM "FinanceDelivery" delivery
      JOIN matching ON matching.id = delivery."orderId"
      WHERE delivery."workspaceId" = ${s.workspaceId}::uuid
        AND delivery."projectId" = ${s.projectId}::uuid
      UNION ALL
      SELECT source."deliveryId" AS id, source."orderId"
      FROM "SalesDeliverySource" source
      JOIN matching ON matching.id = source."orderId"
      JOIN "FinanceDelivery" delivery
        ON (source."workspaceId", source."projectId", source."deliveryId") =
           (delivery."workspaceId", delivery."projectId", delivery.id)
      WHERE source."workspaceId" = ${s.workspaceId}::uuid
        AND source."projectId" = ${s.projectId}::uuid
        AND source."orderId" <> delivery."orderId"
    ),
    invoice_links AS (
      SELECT reference."orderId", issued.id AS "issuedId"
      FROM delivery_references reference
      JOIN "FinanceIssuedInvoice" issued
        ON issued."workspaceId" = ${s.workspaceId}::uuid
        AND issued."projectId" = ${s.projectId}::uuid
        AND issued."deliveryId" = reference.id
      UNION
      SELECT allocation."orderId", allocation."invoiceId"
      FROM "SalesInvoiceAllocation" allocation
      JOIN matching ON matching.id = allocation."orderId"
      WHERE allocation."workspaceId" = ${s.workspaceId}::uuid
        AND allocation."projectId" = ${s.projectId}::uuid
    ),
    invoice_documents AS (
      SELECT link."orderId", issued."invoiceId",
             issued."invoiceId" IS NOT NULL OR
               COALESCE(issued.snapshot ->> 'total' !~ '^[0]+([.][0]+)?$', TRUE) AS payable
      FROM invoice_links link
      JOIN "FinanceIssuedInvoice" issued
        ON issued."workspaceId" = ${s.workspaceId}::uuid
        AND issued."projectId" = ${s.projectId}::uuid
        AND issued.id = link."issuedId"
    ),
    invoice_counts AS (
      SELECT "orderId", count(*)::int AS "issuedCount",
             (count(*) FILTER (WHERE payable))::int AS "payableCount"
      FROM invoice_documents
      GROUP BY "orderId"
    ),
    allocated_delivery_positions AS (
      SELECT allocation."deliveryId", allocation."orderId", allocation."orderLineId",
             sum(allocation.quantity) AS quantity
      FROM "SalesInvoiceAllocation" allocation
      JOIN delivery_references reference
        ON (reference.id, reference."orderId") = (allocation."deliveryId", allocation."orderId")
      WHERE allocation."workspaceId" = ${s.workspaceId}::uuid
        AND allocation."projectId" = ${s.projectId}::uuid
      GROUP BY allocation."deliveryId", allocation."orderId", allocation."orderLineId"
    ),
    delivery_coverage AS (
      SELECT reference."orderId",
        EXISTS (
          SELECT 1 FROM "FinanceIssuedInvoice" issued
          WHERE issued."workspaceId" = delivery."workspaceId"
            AND issued."projectId" = delivery."projectId"
            AND issued."deliveryId" = reference.id
        ) OR (
          EXISTS (
            SELECT 1 FROM allocated_delivery_positions billed
            WHERE (billed."deliveryId", billed."orderId") = (reference.id, reference."orderId")
          )
          AND NOT EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(delivery.lines) = 'array'
                THEN delivery.lines ELSE '[]'::jsonb END
            ) AS position(value)
            LEFT JOIN allocated_delivery_positions billed
              ON (billed."deliveryId", billed."orderId", billed."orderLineId"::text) =
                 (reference.id, reference."orderId", lower(position.value->>'lineId'))
            WHERE COALESCE(lower(position.value->>'orderId'), delivery."orderId"::text) =
                  reference."orderId"::text
              AND CASE WHEN position.value->>'quantity' ~ '^[0-9]{1,10}([.][0-9]{1,6})?$'
                THEN COALESCE(billed.quantity, 0) < (position.value->>'quantity')::numeric
                ELSE TRUE END
          )
        ) AS covered
      FROM delivery_references reference
      JOIN "FinanceDelivery" delivery
        ON delivery."workspaceId" = ${s.workspaceId}::uuid
        AND delivery."projectId" = ${s.projectId}::uuid
        AND delivery.id = reference.id
    ),
    delivery_counts AS (
      SELECT "orderId", count(*)::int AS "deliveredCount",
             (count(*) FILTER (WHERE covered))::int AS "invoicedDeliveryCount"
      FROM delivery_coverage
      GROUP BY "orderId"
    ),
    stock AS (${orderStock(stock)}),
    facts AS (
      SELECT matching.*,
             line_totals.fulfillment,
             CASE WHEN matching."orderStatus"='draft' THEN 'unavailable'
                  WHEN matching."orderStatus" <> 'open' OR matching."directFulfillment"
                    OR NOT COALESCE(line_totals.warehouse,false) THEN 'not_applicable'
                  WHEN line_totals."unlinkedDemand" THEN 'unavailable'
                  ELSE COALESCE(stock.availability,'unavailable') END AS availability,
             (COALESCE(stock.review,false) OR COALESCE((${advanceReview(s)}),false)) AS review,
             COALESCE(delivery."deliveredCount", 0) AS "deliveredCount",
             COALESCE(delivery."invoicedDeliveryCount", 0) AS "invoicedDeliveryCount",
             COALESCE(invoices."issuedCount", 0) AS "issuedCount",
             COALESCE(invoices."payableCount", 0) AS "payableCount",
             COALESCE(line_totals.outstanding, FALSE) AS "hasOutstanding",
             COALESCE(line_totals."serviceOnly", FALSE) AND NOT matching."directFulfillment" AS "serviceOnly",
             service_unbilled."orderId" IS NOT NULL AS "serviceUnbilled",
             matching."orderStatus" = 'open' AND COALESCE(line_totals.warehouse, FALSE) AS "awaitingDelivery",
             matching."orderStatus" <> 'draft' AND delivery."orderId" IS NOT NULL AND COALESCE(line_totals.warehouse, FALSE) AS "partiallyDelivered",
             matching."orderStatus" <> 'draft' AND (
               service_unbilled."orderId" IS NOT NULL OR
               (delivery."deliveredCount" > delivery."invoicedDeliveryCount") IS TRUE
             ) AS "awaitingInvoice"
      FROM matching
      LEFT JOIN stock ON stock."orderId" = matching.id
      LEFT JOIN line_totals ON line_totals."orderId" = matching.id
      LEFT JOIN service_unbilled ON service_unbilled."orderId" = matching.id
      LEFT JOIN delivery_counts delivery ON delivery."orderId" = matching.id
      LEFT JOIN invoice_counts invoices ON invoices."orderId" = matching.id
    ),
    classified AS (
      SELECT facts.*,
        ("orderStatus"='open' AND ("offerAccepted" OR "explicitlyReleased")
          AND availability IN ('available','reserved') AND NOT review) AS deliverable,
        CASE WHEN "orderStatus"='draft' THEN 'release_missing'
             WHEN "orderStatus"<>'open' THEN NULL
             WHEN NOT ("offerAccepted" OR "explicitlyReleased") THEN 'release_missing'
             WHEN availability='missing_stock' THEN 'missing_stock'
             WHEN review THEN 'review_required'
             WHEN "hasOutstanding" AND "deliveryDate" < (
               SELECT to_char(now() AT TIME ZONE timezone,'YYYY-MM-DD')
               FROM "Project" WHERE id=${s.projectId}::uuid AND "workspaceId"=${s.workspaceId}::uuid
             ) THEN 'delivery_overdue'
             WHEN availability='unavailable' THEN 'unavailable'
        END AS clarification
      FROM facts
    ),
    facets AS (
      SELECT jsonb_build_object(
        'all', (count(*) FILTER (WHERE ${groupFilter}))::int,
        'open', (count(*) FILTER (WHERE ${groupFilter} AND "orderStatus" = 'open'))::int,
        'closed', (count(*) FILTER (WHERE ${groupFilter} AND "orderStatus" = 'closed'))::int,
        'draft', (count(*) FILTER (WHERE ${groupFilter} AND "orderStatus" = 'draft'))::int
      ) AS counts,
      jsonb_build_object(
        'awaiting_delivery', (count(*) FILTER (WHERE ${statusFilter} AND "awaitingDelivery"))::int,
        'partially_delivered', (count(*) FILTER (WHERE ${statusFilter} AND "partiallyDelivered"))::int,
        'awaiting_invoice', (count(*) FILTER (WHERE ${statusFilter} AND "awaitingInvoice"))::int,
        'clarification', (count(*) FILTER (WHERE ${statusFilter} AND ${workGroupMatch.clarification}))::int,
        'missing_stock', CASE WHEN ${!!stock} THEN (count(*) FILTER (WHERE ${statusFilter} AND ${workGroupMatch.missing_stock}))::int END,
        'deliverable', CASE WHEN ${!!stock} THEN (count(*) FILTER (WHERE ${statusFilter} AND deliverable))::int END
      ) AS "groupCounts"
      FROM classified
    ),
    page AS (
      SELECT * FROM classified
      WHERE ${statusFilter} AND ${groupFilter}
      ORDER BY ${orderSequence}
      OFFSET ${offset} LIMIT ${pageSize}
    ),
    shipment_status AS (${orderShipments(shipments)}),
    page_amounts AS (
      SELECT line."orderId", jsonb_agg(jsonb_build_object(
        'unitNet', line."unitNet", 'quantity', trim_scale(line.effective)::text
      )) AS "effectiveLines"
      FROM line_state line JOIN page ON line."orderId" = page.id
      WHERE ${webProjection} GROUP BY line."orderId"
    ),
    page_finance_links AS (
      SELECT documents."orderId", array_agg(documents."invoiceId") AS "invoiceIds"
      FROM invoice_documents documents
      JOIN page ON page.id = documents."orderId"
      WHERE documents."invoiceId" IS NOT NULL AND ${webProjection}
      GROUP BY documents."orderId"
    )
    SELECT page.*, facets.counts, facets."groupCounts",page_amounts."effectiveLines",
           COALESCE(shipment_status.status,'unavailable') AS "shippingStatus",
           COALESCE(page_finance_links."invoiceIds", '{}'::uuid[]) AS "invoiceIds"
    FROM facets
    LEFT JOIN page ON TRUE
    LEFT JOIN page_finance_links ON page_finance_links."orderId" = page.id
    LEFT JOIN shipment_status ON shipment_status."orderId" = page.id
    LEFT JOIN page_amounts ON page_amounts."orderId" = page.id
    ORDER BY ${orderSequence}
  `;
  const counts = rows[0]?.counts ?? emptyCounts;
  const groupCounts = rows[0]?.groupCounts ?? emptyGroupCounts;
  const total = counts[orderStatus ?? "all"];
  const orders = rows.filter((row) => row.id !== null);
  const states =
    webProjection && orders.some(({ payableCount }) => payableCount > 0)
      ? await readIssuedPaymentStates(
          tx,
          s,
          orders.flatMap(({ invoiceIds }) => invoiceIds),
        )
      : null;

  const reservations = stock ? await reservationSummaries(tx, s, orders.map(({ id }) => id)) : new Map();
  const items = orders.map((row): SalesOrderListItem => {
    const {
      id,
      orderNumber,
      draftReference,
      customerName,
      createdAt,
      orderStatus,
      offerAccepted,
      explicitlyReleased,
      deliveredCount,
      invoicedDeliveryCount,
      issuedCount,
      hasOutstanding,
      partiallyDelivered,
      serviceOnly,
      immediateSale,
      serviceUnbilled,
    } = row;
    const deliveryStatus = !deliveredCount
      ? "not_delivered"
      : partiallyDelivered
        ? "partially_delivered"
        : "delivered";
    const invoiceStatus = !issuedCount
      ? "not_issued"
      : hasOutstanding ||
          serviceUnbilled ||
          invoicedDeliveryCount < deliveredCount
        ? "partially_issued"
        : "issued";
    return {
      id,
      orderNumber,
      ...(webProjection && draftReference && { draftReference }),
      customerName,
      createdAt: createdAt.toISOString(),
      orderValue: orderNet(row),
      deliveryDate: row.deliveryDate,
      source: row.source,
      availability: row.availability,
      fulfillment: row.fulfillment,
      clarification: row.clarification,
      shippingStatus: row.shippingStatus,
      orderStatus,
      ...(reservations.has(id) && { reservationLifecycle: reservations.get(id) }),
      ...(serviceOnly && { serviceOnly }),
      ...(immediateSale && { immediateSale: true as const }),
      releaseStatus:
        orderStatus === "draft"
          ? "not_released"
          : explicitlyReleased
            ? "released"
            : offerAccepted
              ? "offer_accepted"
              : "unavailable",
      deliveryStatus,
      invoiceStatus,
      paymentStatus: paymentStatus(row, states),
    };
  });

  return { total, page, pageSize, counts, groupCounts, items };
}
