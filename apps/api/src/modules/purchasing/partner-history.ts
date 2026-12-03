import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  purchasingPartnerOrdersQuery,
  purchasingPartnerPriceHistoryQuery,
  purchasingPartnerReliabilityQuery,
  type PurchasingPartnerOrders,
  type PurchasingPartnerPriceHistory,
  type PurchasingPartnerReliability,
} from "../../../../../packages/schemas/src/purchasing-partner-history.ts";
import { requirePartnerHistoryAccess } from "../crm/contract.ts";
import { purchasingArticleReferences } from "../inventory/contract.ts";
import { DomainError } from "../../shared.ts";
import {
  purchaseOrderReceiptProgressSql,
  purchaseOrderStatusSql,
} from "./orders.ts";
import { projectSourcePrice } from "./prices.ts";

async function supplierProfile(tx: DbTx, scope: Scope, partnerId: string) {
  const partner = await requirePartnerHistoryAccess(tx, scope, partnerId);
  const supplier = await tx.purchasingSupplier.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      partnerId: partner.id,
    },
    select: { id: true },
  });
  if (!supplier) throw new DomainError("NOT_FOUND", 404);
  return supplier.id;
}

const day = (date: Date) => date.toISOString().slice(0, 10);

type OrderItem = PurchasingPartnerOrders["items"][number];
type OrderRow = Omit<OrderItem, "issuedAt" | "promisedDeliveryOn"> & {
  issuedAt: Date;
  promisedDeliveryOn: Date | null;
};

export async function partnerOrders(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  rawQuery: unknown,
): Promise<PurchasingPartnerOrders> {
  const { limit, afterIssuedAt, afterId } =
    purchasingPartnerOrdersQuery.parse(rawQuery);
  const supplierId = await supplierProfile(tx, scope, partnerId);
  const cursor =
    afterIssuedAt && afterId
      ? Prisma.sql`AND ("issuedAt", id)
        < (${afterIssuedAt}::timestamptz, ${afterId}::uuid)`
      : Prisma.empty;
  const rows = await tx.$queryRaw<OrderRow[]>`
    SELECT issued.id, issued."supplierId", issued.number,
      issued."issuedAt", issued."promisedDeliveryOn",
      (${purchaseOrderStatusSql}) AS status
    FROM (
      SELECT id, "workspaceId", "projectId", "supplierId", number, "issuedAt", "promisedDeliveryOn"
      FROM "PurchasingOrder"
      WHERE "workspaceId" = ${scope.workspaceId}::uuid
        AND "projectId" = ${scope.projectId}::uuid
        AND "supplierId" = ${supplierId}::uuid
        ${cursor}
      ORDER BY "issuedAt" DESC, id DESC
      LIMIT ${limit + 1}
    ) issued
    ${purchaseOrderReceiptProgressSql}
    ORDER BY issued."issuedAt" DESC, issued.id DESC
  `;
  const items = rows.slice(0, limit).map((row) => ({
    ...row,
    issuedAt: row.issuedAt.toISOString(),
    promisedDeliveryOn: row.promisedDeliveryOn && day(row.promisedDeliveryOn),
  }));
  const last = items.at(-1);
  return {
    items,
    next:
      rows.length > limit && last
        ? { issuedAt: last.issuedAt, id: last.id }
        : null,
  };
}

type PriceReferences = Pick<
  PurchasingPartnerPriceHistory["items"][number],
  "supplierId" | "sourceId" | "articleId" | "supplierSku"
>;
type PriceRow = PriceReferences & Parameters<typeof projectSourcePrice>[0];

export async function partnerPriceHistory(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  rawQuery: unknown,
): Promise<PurchasingPartnerPriceHistory> {
  const { from, through, limit, afterDay, afterId } =
    purchasingPartnerPriceHistoryQuery.parse(rawQuery);
  const supplierId = await supplierProfile(tx, scope, partnerId);
  // Native price reads require Inventory read access. The scoped supplier-source
  // foreign key guarantees an Inventory article for every price point.
  await purchasingArticleReferences(tx, scope, []);
  const cursor =
    afterDay && afterId
      ? Prisma.sql`AND (p."validFrom", p.id) < (${afterDay}::date, ${afterId}::uuid)`
      : Prisma.empty;
  const rows = await tx.$queryRaw<PriceRow[]>`
    SELECT p.id, p."sourceId", p."sourceVersion", p.currency, p."netMicros",
      p."unitCode", p."baseUnitCode", p.numerator, p.denominator,
      p."validFrom", p."createdAt",
      s."supplierId", s."articleId", s."supplierSku"
    FROM "PurchasingSupplierSource" s
    JOIN "PurchasingSourcePrice" p
      ON (p."workspaceId", p."projectId", p."sourceId") = (s."workspaceId", s."projectId", s.id)
    WHERE s."workspaceId" = ${scope.workspaceId}::uuid
      AND s."projectId" = ${scope.projectId}::uuid
      AND s."supplierId" = ${supplierId}::uuid
      ${from ? Prisma.sql`AND p."validFrom" >= ${from}::date` : Prisma.empty}
      ${through ? Prisma.sql`AND p."validFrom" <= ${through}::date` : Prisma.empty}
      ${cursor}
    ORDER BY p."validFrom" DESC, p.id DESC
    LIMIT ${limit + 1}
  `;
  const items = rows.slice(0, limit).map((row) => ({
    ...projectSourcePrice(row),
    supplierId: row.supplierId,
    sourceId: row.sourceId,
    articleId: row.articleId,
    supplierSku: row.supplierSku,
  }));
  const last = items.at(-1);
  return {
    items,
    next:
      rows.length > limit && last ? { day: last.validFrom, id: last.id } : null,
  };
}

type ReliabilityCounts = Omit<
  PurchasingPartnerReliability,
  "asOf" | "from" | "through" | "eligibleOrders" | "onTimeRateBps"
>;

export async function partnerReliability(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  rawQuery: unknown,
): Promise<PurchasingPartnerReliability> {
  const { from, through } = purchasingPartnerReliabilityQuery.parse(rawQuery);
  const supplierId = await supplierProfile(tx, scope, partnerId);
  const asOf = new Date();
  const [counts] = await tx.$queryRaw<[ReliabilityCounts]>`
    WITH eligible_or_excluded AS (
      SELECT issued."promisedDeliveryOn" AS promise, cancellation.id AS cancelled,
        progress."receivedInFull", progress."receivedInFullOnTime", progress."anyReceived"
      FROM "PurchasingOrder" issued
      LEFT JOIN "PurchasingOrderCancellation" cancellation
        ON (cancellation."workspaceId", cancellation."projectId", cancellation."orderId")
          = (issued."workspaceId", issued."projectId", issued.id)
      LEFT JOIN LATERAL (
        SELECT bool_and(received.total >= line."orderedBaseQuantity") AS "receivedInFull",
          bool_and(received."onTime" >= line."orderedBaseQuantity") AS "receivedInFullOnTime",
          bool_or(received.total > 0) AS "anyReceived"
        FROM "PurchasingOrderLine" line
        CROSS JOIN LATERAL (
          SELECT coalesce(sum(posting."stockQuantity"), 0) AS total,
            coalesce(sum(posting."stockQuantity") FILTER (
              WHERE receipt."receivedAt" < ((issued."promisedDeliveryOn" + 1)::timestamp AT TIME ZONE 'UTC')
            ), 0) AS "onTime"
          FROM "PurchasingReceiptLine" posting
          JOIN "PurchasingReceipt" receipt
            ON (receipt."workspaceId", receipt."projectId", receipt."orderId", receipt.id)
              = (posting."workspaceId", posting."projectId", posting."orderId", posting."receiptId")
          WHERE (posting."workspaceId", posting."projectId", posting."orderId", posting."orderLineId")
            = (line."workspaceId", line."projectId", line."orderId", line.id)
            AND receipt."receivedAt" <= ${asOf}::timestamptz
        ) received
        WHERE (line."workspaceId", line."projectId", line."orderId")
          = (issued."workspaceId", issued."projectId", issued.id)
      ) progress ON cancellation.id IS NULL AND issued."promisedDeliveryOn" IS NOT NULL
      WHERE issued."workspaceId" = ${scope.workspaceId}::uuid
        AND issued."projectId" = ${scope.projectId}::uuid
        AND issued."supplierId" = ${supplierId}::uuid
        AND (
          issued."promisedDeliveryOn" IS NULL
          OR (
            issued."promisedDeliveryOn" < ${day(asOf)}::date
            ${from ? Prisma.sql`AND issued."promisedDeliveryOn" >= ${from}::date` : Prisma.empty}
            ${through ? Prisma.sql`AND issued."promisedDeliveryOn" <= ${through}::date` : Prisma.empty}
          )
        )
    )
    SELECT
      count(*) FILTER (WHERE promise IS NOT NULL AND cancelled IS NULL AND "receivedInFullOnTime")::int AS "onTimeOrders",
      count(*) FILTER (WHERE promise IS NOT NULL AND cancelled IS NULL AND "receivedInFull" AND NOT "receivedInFullOnTime")::int AS "lateOrders",
      count(*) FILTER (WHERE promise IS NOT NULL AND cancelled IS NULL AND "anyReceived" AND NOT "receivedInFull")::int AS "overduePartialOrders",
      count(*) FILTER (WHERE promise IS NOT NULL AND cancelled IS NULL AND NOT coalesce("anyReceived", false))::int AS "overdueUnreceivedOrders",
      count(*) FILTER (WHERE promise IS NOT NULL AND cancelled IS NOT NULL)::int AS "excludedCancelledOrders",
      count(*) FILTER (WHERE promise IS NULL)::int AS "excludedUndatedOrders"
    FROM eligible_or_excluded
  `;
  const eligibleOrders =
    counts.onTimeOrders +
    counts.lateOrders +
    counts.overduePartialOrders +
    counts.overdueUnreceivedOrders;
  return {
    asOf: asOf.toISOString(),
    from: from ?? null,
    through: through ?? null,
    ...counts,
    eligibleOrders,
    onTimeRateBps: eligibleOrders
      ? Math.round((counts.onTimeOrders * 10_000) / eligibleOrders)
      : null,
  };
}
