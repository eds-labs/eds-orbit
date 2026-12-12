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
import { DomainError } from "../../shared.ts";

type OrderRow = Omit<
  SalesOrderListItem,
  | "createdAt"
  | "releaseStatus"
  | "deliveryStatus"
  | "invoiceStatus"
  | "paymentStatus"
> & {
  createdAt: Date;
  offerAccepted: boolean;
  explicitlyReleased: boolean;
};

type DeliverySummary = {
  deliveredCount: number;
  issuedCount: number;
  payableCount: number;
  invoiceIds: string[];
};

type PageRow = DeliverySummary & {
  counts: SalesOrderList["counts"];
  groupCounts: SalesOrderList["groupCounts"];
  hasOutstanding: boolean;
  partiallyDelivered: boolean;
} & (OrderRow | { [Property in keyof OrderRow]: null });

const sortColumns = {
  orderNumber: Prisma.sql`lower("orderNumber")`,
  customerName: Prisma.sql`lower("customerName")`,
  createdAt: Prisma.sql`"createdAt"`,
  orderStatus: Prisma.sql`"orderStatus"`,
} satisfies Record<SalesOrderSort, Prisma.Sql>;

const workGroupMatch = {
  awaiting_delivery: Prisma.sql`"awaitingDelivery"`,
  partially_delivered: Prisma.sql`"partiallyDelivered"`,
  awaiting_invoice: Prisma.sql`"awaitingInvoice"`,
} satisfies Record<SalesOrderWorkGroup, Prisma.Sql>;

const emptyCounts = { all: 0, open: 0, closed: 0, draft: 0 };
const emptyGroupCounts = {
  awaiting_delivery: 0,
  partially_delivered: 0,
  awaiting_invoice: 0,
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
           ${customerName} AS "customerName", sale."createdAt",
           sale.status AS "orderStatus", (offer."acceptedAt" IS NOT NULL) AS "offerAccepted",
           (sale."releaseVersion" IS NOT NULL) AS "explicitlyReleased"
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
): Promise<SalesOrderList> {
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
  const statusFilter = orderStatus
    ? Prisma.sql`"orderStatus" = ${orderStatus}`
    : Prisma.sql`TRUE`;
  const groupFilter = workGroup ? workGroupMatch[workGroup] : Prisma.sql`TRUE`;
  const orderDirection =
    direction === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const orderSequence = Prisma.sql`${sortColumns[sort]} ${orderDirection} NULLS LAST, id`;
  const offset = (page - 1) * pageSize;
  // Facets and page membership share one statement snapshot of Sales-owned facts.
  const rows = await tx.$queryRaw<PageRow[]>`
    WITH matching AS (${matchingOrders(s, q, customerId, companyId)}),
    outstanding AS (
      SELECT DISTINCT line."orderId"
      FROM "FinanceSaleLine" line
      JOIN matching ON matching.id = line."orderId"
      WHERE line."workspaceId" = ${s.workspaceId}::uuid
        AND line."projectId" = ${s.projectId}::uuid
        AND line.quantity > line.delivered + line.canceled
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
    delivery_documents AS (
      SELECT delivery."orderId", issued.id AS "issuedId", issued."invoiceId",
             issued."invoiceId" IS NOT NULL OR
               COALESCE(issued.snapshot ->> 'total' !~ '^[0]+([.][0]+)?$', TRUE) AS payable
      FROM delivery_references delivery
      LEFT JOIN "FinanceIssuedInvoice" issued
        ON issued."workspaceId" = ${s.workspaceId}::uuid
        AND issued."projectId" = ${s.projectId}::uuid
        AND issued."deliveryId" = delivery.id
    ),
    document_counts AS (
      SELECT "orderId", count(*)::int AS "deliveredCount",
             count("issuedId")::int AS "issuedCount",
             (count("issuedId") FILTER (WHERE payable))::int AS "payableCount"
      FROM delivery_documents
      GROUP BY "orderId"
    ),
    classified AS (
      SELECT matching.*,
             COALESCE(documents."deliveredCount", 0) AS "deliveredCount",
             COALESCE(documents."issuedCount", 0) AS "issuedCount",
             COALESCE(documents."payableCount", 0) AS "payableCount",
             outstanding."orderId" IS NOT NULL AS "hasOutstanding",
             matching."orderStatus" = 'open' AND outstanding."orderId" IS NOT NULL AS "awaitingDelivery",
             matching."orderStatus" <> 'draft' AND documents."orderId" IS NOT NULL AND outstanding."orderId" IS NOT NULL AS "partiallyDelivered",
             matching."orderStatus" <> 'draft' AND (documents."deliveredCount" > documents."issuedCount") IS TRUE AS "awaitingInvoice"
      FROM matching
      LEFT JOIN outstanding ON outstanding."orderId" = matching.id
      LEFT JOIN document_counts documents ON documents."orderId" = matching.id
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
        'awaiting_invoice', (count(*) FILTER (WHERE ${statusFilter} AND "awaitingInvoice"))::int
      ) AS "groupCounts"
      FROM classified
    ),
    page AS (
      SELECT * FROM classified
      WHERE ${statusFilter} AND ${groupFilter}
      ORDER BY ${orderSequence}
      OFFSET ${offset} LIMIT ${pageSize}
    ),
    page_finance_links AS (
      SELECT documents."orderId", array_agg(documents."invoiceId") AS "invoiceIds"
      FROM delivery_documents documents
      JOIN page ON page.id = documents."orderId"
      WHERE documents."invoiceId" IS NOT NULL
      GROUP BY documents."orderId"
    )
    SELECT page.*, facets.counts, facets."groupCounts",
           COALESCE(page_finance_links."invoiceIds", '{}'::uuid[]) AS "invoiceIds"
    FROM facets
    LEFT JOIN page ON TRUE
    LEFT JOIN page_finance_links ON page_finance_links."orderId" = page.id
    ORDER BY ${orderSequence}
  `;
  const counts = rows[0]?.counts ?? emptyCounts;
  const groupCounts = rows[0]?.groupCounts ?? emptyGroupCounts;
  const total = counts[orderStatus ?? "all"];
  const orders = rows.filter((row) => row.id !== null);
  const states = orders.some(({ payableCount }) => payableCount > 0)
    ? await readIssuedPaymentStates(
        tx,
        s,
        orders.flatMap(({ invoiceIds }) => invoiceIds),
      )
    : null;

  const items = orders.map((row): SalesOrderListItem => {
    const {
      id,
      orderNumber,
      customerName,
      createdAt,
      orderStatus,
      offerAccepted,
      explicitlyReleased,
      deliveredCount,
      issuedCount,
      hasOutstanding,
      partiallyDelivered,
    } = row;
    const deliveryStatus = !deliveredCount
      ? "not_delivered"
      : partiallyDelivered
        ? "partially_delivered"
        : "delivered";
    const invoiceStatus = !issuedCount
      ? "not_issued"
      : hasOutstanding || issuedCount < deliveredCount
        ? "partially_issued"
        : "issued";
    return {
      id,
      orderNumber,
      customerName,
      createdAt: createdAt.toISOString(),
      orderStatus,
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
