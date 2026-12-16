import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { salesCurrencies } from "../../../../../packages/schemas/src/sales-line.ts";
import type { SalesOrderListItem } from "../../../../../packages/schemas/src/sales-order-list.ts";
import { salesOrderDraftSnapshot } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { DomainError } from "../../shared.ts";
import { formatMicros, parseAmount } from "../finance/contract.ts";
import { salesShipmentStatus } from "../logistics/contract.ts";
import { salesStockIndicators } from "../inventory/contract.ts";
import { salesLineNet, salesLineTotals } from "./line-amounts.ts";

type Projection = Awaited<ReturnType<typeof salesStockIndicators>>;

export type PageAmounts = {
  currency: string | null;
  draft: unknown;
  effectiveLines: { unitNet: string; quantity: string }[] | null;
};

/** Effective prices already include the commercial discount. Calculate net
 * per remaining commitment (including fulfilled units) at currency precision,
 * exactly as for an amendment. Drafts have no operational positions yet. */
export function orderNet(row: PageAmounts): SalesOrderListItem["orderValue"] {
  try {
    if (row.draft) {
      const draft = salesOrderDraftSnapshot.safeParse(row.draft);
      if (!draft.success) return null;
      const { currency, totals } = salesLineTotals(draft.data);
      return { amount: totals.net, currency, basis: "net" };
    }
    const currency = salesCurrencies.safeParse(row.currency).data;
    if (!currency || !row.effectiveLines?.length) return null;
    let net = 0n;
    for (const { unitNet, quantity } of row.effectiveLines) {
      const price = parseAmount(unitNet, currency);
      if (price < 0n) return null;
      if (quantity !== "0") net += salesLineNet(currency, price, quantity);
    }
    return { amount: formatMicros(net, currency), currency, basis: "net" };
  } catch (error) {
    // Invalid legacy pricing cannot be presented as a zero-value order.
    if (error instanceof DomainError && error.status === 422) return null;
    throw error;
  }
}

/** All raw facts stay inside one statement snapshot. Aggregate only after
 * converting each commercial position into its exact frozen stock components,
 * and only within the same order and inventory position. Free stock is a
 * per-order indication, not an allocation between competing orders. */
export function orderStock(stock: Projection) {
  if (!stock)
    return Prisma.sql`SELECT NULL::uuid AS "orderId", NULL::text AS availability,
                             false AS review WHERE false`;
  return Prisma.sql`
    WITH positions AS (${stock.positions}), review AS (${stock.review}),
    demand AS (
      SELECT line."orderId", line."articleId", position.id, position."articleId" AS component,
             position.available, line.need,
             CASE WHEN line."setSnapshot" IS NOT NULL THEN
               CASE WHEN part->>'quantityPerSet' ~ '^[1-9][0-9]{0,9}$'
                      AND mod(line.need,1)=0
                    THEN line.need * (part->>'quantityPerSet')::numeric END
             WHEN line."unitSnapshot" IS NULL AND mod(line.need,1)=0 THEN line.need
             WHEN line."unitSnapshot"->>'numerator' ~ '^[1-9][0-9]{0,17}$'
              AND line."unitSnapshot"->>'denominator' ~ '^[1-9][0-9]{0,17}$'
               THEN CASE WHEN mod(line.need * (line."unitSnapshot"->>'numerator')::numeric,
                                       (line."unitSnapshot"->>'denominator')::numeric) = 0
                         THEN div(line.need * (line."unitSnapshot"->>'numerator')::numeric,
                                       (line."unitSnapshot"->>'denominator')::numeric) END
             END AS units
      FROM line_state line
      LEFT JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(line."setSnapshot"->'components') = 'array'
             THEN line."setSnapshot"->'components' ELSE '[]'::jsonb END
      ) part ON TRUE
      LEFT JOIN positions position ON position.id = CASE
        WHEN line."setSnapshot" IS NULL THEN line."itemId"
        WHEN pg_input_is_valid(part->>'itemId','uuid') THEN (part->>'itemId')::uuid END
      WHERE line.pending AND line.physical
    ),
    needed AS (
      SELECT demand."orderId", demand.id,
             bool_or(demand.units IS NULL OR demand.units NOT BETWEEN 0 AND 2147483647 OR demand.id IS NULL) AS unknown,
             sum(demand.units) AS needed, min(demand.available) AS available,
             bool_or(article."articleId" IS NOT NULL OR component."articleId" IS NOT NULL) AS review
      FROM demand
      LEFT JOIN review article ON article."articleId"=demand."articleId"
      LEFT JOIN review component ON component."articleId"=demand.component
      GROUP BY demand."orderId", demand.id
    )
    SELECT "orderId",
      CASE WHEN bool_or(unknown) THEN 'unavailable'
           WHEN bool_and(needed = 0) THEN 'reserved'
           WHEN bool_or(needed > available) THEN 'missing_stock'
           ELSE 'available' END AS availability,
      bool_or(review) AS review
    FROM needed GROUP BY "orderId"
  `;
}

/** Keep advance-controlled orders in review. Only the delivery preview can
 * establish that their current revision, destination and balance qualify. */
export function advanceReview(s: Scope) {
  return Prisma.sql`
    EXISTS (SELECT 1 FROM "SalesAdvanceRequest" request
      WHERE request."workspaceId" = ${s.workspaceId}::uuid
        AND request."projectId" = ${s.projectId}::uuid AND request."orderId" = matching.id)
    OR (SELECT profile.kind FROM "SalesOrderProcessAssignment" profile
      WHERE profile."workspaceId" = ${s.workspaceId}::uuid
        AND profile."projectId" = ${s.projectId}::uuid AND profile."orderId" = matching.id
      ORDER BY profile.sequence DESC LIMIT 1) = 'prepayment'
  `;
}

const shipmentSummary = Prisma.sql`CASE WHEN NOT bool_and(shipment.status IN ('pending','label_created','in_transit','out_for_delivery','delivered'))
             THEN 'unavailable'
           WHEN count(DISTINCT shipment.status)>1 THEN 'mixed'
           ELSE min(shipment.status) END`;

/** Only shipments tied to both a visible delivery and this order's positions
 * count. A booked delivery alone says nothing about transport. */
export async function readOrderTransport(
  tx: DbTx, s: Scope, deliveryIds: string[], lineIds: string[],
) {
  if (!deliveryIds.length || !lineIds.length) return;
  const source = await salesShipmentStatus(tx, s);
  if (!source) return;
  const [row] = await tx.$queryRaw<{ status: SalesOrderListItem["shippingStatus"] | null }[]>`
    SELECT ${shipmentSummary} AS status
    FROM (${source}) shipment
    WHERE shipment."deliveryId" = ANY(${deliveryIds}::uuid[])
      AND shipment."lineId" = ANY(${lineIds}::text[])
  `;
  return row?.status ?? undefined;
}

export function orderShipments(source: Prisma.Sql | null) {
  if (!source)
    return Prisma.sql`SELECT NULL::uuid AS "orderId", NULL::text AS status WHERE false`;
  return Prisma.sql`
    SELECT page.id AS "orderId",
      ${shipmentSummary} AS status
    FROM page
    JOIN delivery_references delivery ON delivery."orderId" = page.id
    JOIN (${source}) shipment ON shipment."deliveryId" = delivery.id
    JOIN line_state line ON line."orderId" = page.id AND line.id::text = shipment."lineId"
    GROUP BY page.id
  `;
}

// Both projections must use the same pending quantities, frozen units and reservations.
export const orderStockColumns = Prisma.sql`line."orderId", line."itemId", line."articleId", line."unitSnapshot",
        line."setSnapshot", line."unitNet", line.quantity - line.canceled AS effective,
        line.delivered + line.performed AS done,
        line.quantity - line.delivered - line.performed - line.canceled - line.reserved AS need,
        (line."itemId" IS NOT NULL OR line."setSnapshot" IS NOT NULL) AS physical,
        line.quantity > line.delivered + line.performed + line.canceled AS pending`;

export async function readOrderStock(tx: DbTx, s: Scope, id: string) {
  const stock = await salesStockIndicators(tx, s);
  if (!stock) return;
  const [row] = await tx.$queryRaw<{
    availability: SalesOrderListItem["availability"];
    review: boolean;
  }[]>`
    WITH line_state AS (
      SELECT ${orderStockColumns}
      FROM "FinanceSaleLine" line
      WHERE line."workspaceId" = ${s.workspaceId}::uuid
        AND line."projectId" = ${s.projectId}::uuid
        AND line."orderId" = ${id}::uuid
    )
    SELECT availability, review FROM (${orderStock(stock)}) scoped
  `;
  return row;
}
