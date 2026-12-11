import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesOrderListQuery,
  type SalesOrderList,
  type SalesOrderListItem,
  type SalesOrderSort,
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
};

type DeliverySummary = {
  deliveredCount: number;
  issuedCount: number;
  invoiceIds: string[];
};

type PageRow = DeliverySummary & {
  counts: SalesOrderList["counts"];
  hasOutstanding: boolean;
} & (OrderRow | { [Property in keyof OrderRow]: null });

const sortColumns = {
  orderNumber: Prisma.sql`lower("orderNumber")`,
  customerName: Prisma.sql`lower("customerName")`,
  createdAt: Prisma.sql`"createdAt"`,
  orderStatus: Prisma.sql`"orderStatus"`,
} satisfies Record<SalesOrderSort, Prisma.Sql>;

const customerName = Prisma.sql`
  CASE WHEN jsonb_typeof(offer.snapshot #> '{recipient,name}') = 'string'
       THEN NULLIF(offer.snapshot #>> '{recipient,name}', '')
  END`;

function matchingOrders(
  s: Scope,
  q: string | undefined,
  companyId: string | null,
) {
  // Treat percent, underscore and backslash as literal characters in search.
  const text = q ? "%" + q.replace(/[\\%_]/gu, "\\$&") + "%" : null;
  return Prisma.sql`
    SELECT sale.id, sale."externalKey" AS "orderNumber",
           ${customerName} AS "customerName", sale."createdAt",
           sale.status AS "orderStatus", (offer."acceptedAt" IS NOT NULL) AS "offerAccepted"
    FROM "FinanceSaleOrder" sale
    JOIN "FinanceSaleOffer" offer
      ON (offer."workspaceId", offer."projectId", offer.id) =
         (sale."workspaceId", sale."projectId", sale."offerId")
    WHERE sale."workspaceId" = ${s.workspaceId}::uuid
      AND sale."projectId" = ${s.projectId}::uuid
      ${companyId ? Prisma.sql`AND offer."companyId" = ${companyId}::uuid` : Prisma.empty}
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
  if (!states) return "unavailable";
  if (delivery.invoiceIds.length !== delivery.issuedCount) return "not_posted";
  const values = delivery.invoiceIds.map((id) => states.get(id));
  if (values.some((value) => !value)) return "unavailable";
  if (values.every((value) => value === "settled")) return "settled";
  if (values.every((value) => value === "open")) return "open";
  return "partially_paid";
}

/** Paginate the complete scoped order set before loading document projections. */
export async function listSalesOrders(
  tx: DbTx,
  s: Scope,
  raw: unknown,
): Promise<SalesOrderList> {
  const { q, customerId, orderStatus, sort, direction, page, pageSize } =
    salesOrderListQuery.parse(raw);
  const companyId = await orderCompanyId(tx, s, customerId);
  const emptyCounts = { all: 0, open: 0, closed: 0 };
  if (customerId && !companyId)
    return { items: [], total: 0, page, pageSize, counts: emptyCounts };

  const statusFilter = orderStatus
    ? Prisma.sql`WHERE "orderStatus" = ${orderStatus}`
    : Prisma.empty;
  const orderDirection =
    direction === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const orderSequence = Prisma.sql`${sortColumns[sort]} ${orderDirection} NULLS LAST, id`;
  const offset = (page - 1) * pageSize;
  // Facets, the page and its native Sales states share one statement snapshot.
  const rows = await tx.$queryRaw<PageRow[]>`
    WITH matching AS (${matchingOrders(s, q, companyId)}),
    facets AS (
      SELECT jsonb_build_object(
        'all', count(*)::int,
        'open', count(*) FILTER (WHERE "orderStatus" = 'open')::int,
        'closed', count(*) FILTER (WHERE "orderStatus" = 'closed')::int
      ) AS counts
      FROM matching
    ),
    page AS (
      SELECT * FROM matching
      ${statusFilter}
      ORDER BY ${orderSequence}
      OFFSET ${offset} LIMIT ${pageSize}
    ),
    outstanding AS (
      SELECT DISTINCT line."orderId"
      FROM "FinanceSaleLine" line
      JOIN page ON page.id = line."orderId"
      WHERE line."workspaceId" = ${s.workspaceId}::uuid
        AND line."projectId" = ${s.projectId}::uuid
        AND line.quantity::bigint > line.delivered::bigint + line.canceled::bigint
    ),
    documents AS (
      SELECT delivery."orderId", count(*)::int AS "deliveredCount",
             count(issued.id)::int AS "issuedCount",
             array_remove(array_agg(issued."invoiceId"), NULL) AS "invoiceIds"
      FROM "FinanceDelivery" delivery
      JOIN page ON page.id = delivery."orderId"
      LEFT JOIN "FinanceIssuedInvoice" issued
        ON (issued."workspaceId", issued."projectId", issued."deliveryId") =
           (delivery."workspaceId", delivery."projectId", delivery.id)
      WHERE delivery."workspaceId" = ${s.workspaceId}::uuid
        AND delivery."projectId" = ${s.projectId}::uuid
      GROUP BY delivery."orderId"
    )
    SELECT page.*, facets.counts,
           outstanding."orderId" IS NOT NULL AS "hasOutstanding",
           COALESCE(documents."deliveredCount", 0) AS "deliveredCount",
           COALESCE(documents."issuedCount", 0) AS "issuedCount",
           COALESCE(documents."invoiceIds", '{}'::uuid[]) AS "invoiceIds"
    FROM facets
    LEFT JOIN page ON TRUE
    LEFT JOIN outstanding ON outstanding."orderId" = page.id
    LEFT JOIN documents ON documents."orderId" = page.id
    ORDER BY ${orderSequence}
  `;
  const counts = rows[0]?.counts ?? emptyCounts;
  const total = counts[orderStatus ?? "all"];
  const orders = rows.filter((row) => row.id !== null);
  const states = orders.some(({ issuedCount }) => issuedCount > 0)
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
      deliveredCount,
      issuedCount,
      hasOutstanding,
    } = row;
    const deliveryStatus = !deliveredCount
      ? "not_delivered"
      : hasOutstanding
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
      releaseStatus: offerAccepted ? "offer_accepted" : "unavailable",
      deliveryStatus,
      invoiceStatus,
      paymentStatus: paymentStatus(row, states),
    };
  });

  return { total, page, pageSize, counts, items };
}
