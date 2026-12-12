import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesDeliveryListQuery,
  type SalesDeliveryList,
  type SalesDeliveryListItem,
  type SalesDeliverySort,
} from "../../../../../packages/schemas/src/sales-delivery-list.ts";
import { requireModule } from "./gate.ts";

type DeliveryRow = Omit<SalesDeliveryListItem, "orderRevision"> & {
  orderRevision: number | null;
};
type PageRow = (DeliveryRow | { [Key in keyof DeliveryRow]: null }) & {
  total: number;
};

const sortColumns = {
  reference: Prisma.sql`lower(reference)`,
  orderReference: Prisma.sql`lower("orderReference")`,
  deliveredOn: Prisma.sql`"deliveredOn"`,
  kind: Prisma.sql`kind`,
} satisfies Record<SalesDeliverySort, Prisma.Sql>;

/** List only booked Sales documents from the active project, with page and count
 * evaluated together. Warehouse classification belongs to the delivered lines. */
export async function listSalesDeliveries(
  tx: DbTx,
  s: Scope,
  raw: unknown,
): Promise<SalesDeliveryList> {
  await requireModule(tx, s);
  const { q, kind, sort, direction, page, pageSize } =
    salesDeliveryListQuery.parse(raw);
  const search = q ? "%" + q.replace(/[\\%_]/gu, "\\$&") + "%" : null;
  const orderDirection =
    direction === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const orderSequence = Prisma.sql`${sortColumns[sort]} ${orderDirection}, id`;
  const offset = (page - 1) * pageSize;

  const rows = await tx.$queryRaw<PageRow[]>`
    WITH classified AS (
      SELECT delivery.id, delivery."externalKey" AS reference, delivery."orderId",
             sale."externalKey" AS "orderReference", delivery."orderRevision",
             to_char(delivery."deliveredOn", 'YYYY-MM-DD') AS "deliveredOn",
             CASE
               WHEN delivery."directFulfillment" THEN 'direct'
               WHEN EXISTS (
                 SELECT 1
                 FROM "FinanceSaleLine" line
                 WHERE (line."workspaceId", line."projectId", line."orderId") =
                       (delivery."workspaceId", delivery."projectId", delivery."orderId")
                   AND (line."itemId" IS NOT NULL OR line."setVersionId" IS NOT NULL)
                   AND EXISTS (
                     SELECT 1 FROM jsonb_array_elements(
                       CASE WHEN jsonb_typeof(delivery.lines) = 'array'
                            THEN delivery.lines ELSE '[]'::jsonb END
                     ) AS delivered(value)
                     WHERE lower(delivered.value ->> 'lineId') = line.id::text
                   )
               ) THEN 'delivery'
               ELSE 'service'
             END AS kind
      FROM "FinanceDelivery" delivery
      JOIN "FinanceSaleOrder" sale
        ON (sale."workspaceId", sale."projectId", sale.id) =
           (delivery."workspaceId", delivery."projectId", delivery."orderId")
      WHERE delivery."workspaceId" = ${s.workspaceId}::uuid
        AND delivery."projectId" = ${s.projectId}::uuid
        AND sale.status <> 'draft'
        ${search ? Prisma.sql`AND (delivery."externalKey" ILIKE ${search} OR sale."externalKey" ILIKE ${search})` : Prisma.empty}
    ), matching AS (
      SELECT * FROM classified WHERE ${kind ? Prisma.sql`kind = ${kind}` : Prisma.sql`TRUE`}
    ), total AS (
      SELECT count(*)::int AS total FROM matching
    ), page AS (
      SELECT * FROM matching ORDER BY ${orderSequence} OFFSET ${offset} LIMIT ${pageSize}
    )
    SELECT page.*, total.total
    FROM total LEFT JOIN page ON TRUE
    ORDER BY ${orderSequence}
  `;

  const items = rows
    .filter((row): row is DeliveryRow & { total: number } => row.id !== null)
    .map(({ total: _total, orderRevision, ...delivery }) => ({
      ...delivery,
      ...(orderRevision !== null && { orderRevision }),
    }));
  return { items, total: rows[0]?.total ?? 0, page, pageSize };
}
