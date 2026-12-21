import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesDeliveryListQuery,
  type SalesDeliveryList,
  type SalesDeliveryListItem,
  type SalesDeliverySort,
} from "../../../../../packages/schemas/src/sales-delivery-list.ts";
import { requireModule } from "./gate.ts";
import { readDeliverySourceGroups } from "./delivery-sources.ts";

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
             CASE WHEN jsonb_typeof(commercial.snapshot #> '{recipient,name}') = 'string'
               THEN NULLIF(commercial.snapshot #>> '{recipient,name}', '')
             END AS "customerName",
             CASE
               WHEN delivery."directFulfillment" THEN 'direct'
               WHEN EXISTS (
                 SELECT 1
                 FROM jsonb_array_elements(
                   CASE WHEN jsonb_typeof(delivery.lines) = 'array'
                        THEN delivery.lines ELSE '[]'::jsonb END
                 ) AS delivered(value)
                 JOIN "FinanceSaleLine" line
                   ON (line."workspaceId", line."projectId") =
                      (delivery."workspaceId", delivery."projectId")
                   AND line.id = CASE
                     WHEN (delivered.value ->> 'lineId') ~*
                       '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
                     THEN (delivered.value ->> 'lineId')::uuid
                   END
                 WHERE (line."itemId" IS NOT NULL OR line."setVersionId" IS NOT NULL)
                   AND (
                     (delivered.value ->> 'orderId' IS NULL
                       AND line."orderId" = delivery."orderId")
                     OR (
                       lower(delivered.value ->> 'orderId') = line."orderId"::text
                       AND EXISTS (
                         SELECT 1 FROM "SalesDeliverySource" source
                         WHERE (source."workspaceId", source."projectId", source."deliveryId", source."orderId") =
                               (delivery."workspaceId", delivery."projectId", delivery.id, line."orderId")
                       )
                     )
                   )
               ) THEN 'delivery'
               ELSE 'service'
             END AS kind
      FROM "FinanceDelivery" delivery
      JOIN "FinanceSaleOrder" sale
        ON (sale."workspaceId", sale."projectId", sale.id) =
           (delivery."workspaceId", delivery."projectId", delivery."orderId")
      LEFT JOIN "SalesDeliverySource" anchor
        ON (anchor."workspaceId", anchor."projectId", anchor."deliveryId", anchor."orderId") =
           (delivery."workspaceId", delivery."projectId", delivery.id, delivery."orderId")
      CROSS JOIN LATERAL (
        SELECT CASE WHEN anchor."deliveryId" IS NULL THEN delivery."orderRevision"
                    ELSE anchor."orderRevision" END AS number
      ) pinned
      LEFT JOIN "SalesOrderRevision" revision
        ON (revision."workspaceId", revision."projectId", revision."orderId", revision.revision) =
           (sale."workspaceId", sale."projectId", sale.id, pinned.number)
      LEFT JOIN "FinanceSaleOffer" offer
        ON (offer."workspaceId", offer."projectId", offer.id) =
           (sale."workspaceId", sale."projectId", sale."offerId")
      CROSS JOIN LATERAL (
        SELECT CASE
          WHEN pinned.number IS NOT NULL AND pinned.number <> COALESCE(sale."releaseVersion", 1)
            THEN revision.document -> 'snapshot'
          WHEN sale."offerId" IS NOT NULL THEN offer.snapshot
          ELSE sale."releaseSnapshot"
        END AS snapshot
      ) commercial
      WHERE delivery."workspaceId" = ${s.workspaceId}::uuid
        AND delivery."projectId" = ${s.projectId}::uuid
        AND sale.status <> 'draft'
        ${
          search
            ? Prisma.sql`AND (
          delivery."externalKey" ILIKE ${search}
          OR sale."externalKey" ILIKE ${search}
          OR (jsonb_typeof(commercial.snapshot #> '{recipient,name}') = 'string'
            AND commercial.snapshot #>> '{recipient,name}' ILIKE ${search})
          OR EXISTS (
            SELECT 1 FROM "SalesDeliverySource" source
            WHERE (source."workspaceId", source."projectId", source."deliveryId") =
                  (delivery."workspaceId", delivery."projectId", delivery.id)
              AND source."orderReference" ILIKE ${search}
          )
        )`
            : Prisma.empty
        }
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

  const pageRows = rows.filter(
    (row): row is DeliveryRow & { total: number } => row.id !== null,
  );
  const sourceGroups = await readDeliverySourceGroups(tx, s, pageRows);
  const items = pageRows.map(
    ({ total: _total, orderRevision, ...delivery }) => {
      const linked = sourceGroups.get(delivery.id);
      return {
        ...delivery,
        ...(orderRevision !== null && { orderRevision }),
        ...(linked?.length && {
          sources: linked.map(({ orderId, orderReference, orderRevision }) => ({
            orderId,
            orderReference,
            ...(orderRevision !== null && { orderRevision }),
          })),
        }),
      };
    },
  );
  return { items, total: rows[0]?.total ?? 0, page, pageSize };
}
