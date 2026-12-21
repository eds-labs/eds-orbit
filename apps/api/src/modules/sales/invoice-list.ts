import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesInvoiceListQuery,
  type SalesInvoiceList,
  type SalesInvoiceListItem,
  type SalesInvoiceListQuery,
} from "../../../../../packages/schemas/src/sales-invoice-list.ts";
import { requireModule } from "./gate.ts";

const columns: Record<SalesInvoiceListQuery["sort"], Prisma.Sql> = {
  customerName: Prisma.sql`lower("customerName")`,
  issuedOn: Prisma.sql`"issuedOn"`,
  reference: Prisma.sql`lower(reference)`,
};
const day = z.iso.date();

export async function listSalesInvoices(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
): Promise<SalesInvoiceList> {
  await requireModule(tx, scope);
  const { q, sourceStatus, documentStatus, orderId, deliveryId, sort, direction, page, pageSize } =
    salesInvoiceListQuery.parse(raw);
  const sequence = Prisma.sql`${columns[sort]} ${direction === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`} NULLS LAST, id`;
  const needle = q?.toLowerCase();
  const search = needle
    ? Prisma.sql`
      AND (
        strpos(lower(reference), ${needle}) > 0
        OR strpos(lower("customerName"), ${needle}) > 0
        OR EXISTS (
          SELECT 1 FROM unnest("orderReferences" || "deliveryReferences" || "serviceProofReferences") ref
          WHERE strpos(lower(ref), ${needle}) > 0
        )
      )`
    : Prisma.empty;
  const [result] = await tx.$queryRaw<
    { total: number; items: SalesInvoiceListItem[] }[]
  >`
    WITH documents AS (
      SELECT invoice.id, invoice.number AS reference,
        CASE WHEN invoice.snapshot->>'issueDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          THEN invoice.snapshot->>'issueDate' END AS "issuedOn",
        invoice.snapshot #>> '{recipient,name}' AS "customerName",
        invoice.snapshot->>'currency' AS currency,
        invoice.snapshot->>'total' AS total,
        CASE
          WHEN finding."invoiceId" IS NOT NULL THEN 'legacy_unverified'
          WHEN sources."hasAllocations" THEN 'verified'
          WHEN invoice."deliveryId" IS NOT NULL THEN 'legacy_unverified'
          ELSE 'unavailable'
        END AS "sourceStatus",
        CASE WHEN finding."invoiceId" IS NULL THEN COALESCE(sources.orders, ARRAY[]::text[])
          ELSE ARRAY[]::text[]
        END AS "orderReferences",
        CASE WHEN finding."invoiceId" IS NULL AND sources."hasAllocations"
          THEN COALESCE(sources.deliveries, ARRAY[]::text[])
          WHEN legacy.id IS NOT NULL THEN ARRAY[legacy."externalKey"]
          ELSE ARRAY[]::text[]
        END AS "deliveryReferences",
        CASE WHEN finding."invoiceId" IS NULL THEN COALESCE(sources.services, ARRAY[]::text[])
          ELSE ARRAY[]::text[]
        END AS "serviceProofReferences",
        CASE WHEN finding."invoiceId" IS NULL AND sources."hasAllocations"
          THEN sources."orderIds"::text[]
          WHEN legacy."orderId" IS NOT NULL THEN ARRAY[legacy."orderId"::text]
          ELSE ARRAY[]::text[] END AS "orderIds",
        CASE WHEN finding."invoiceId" IS NULL AND sources."hasAllocations"
          THEN sources."deliveryIds"
          WHEN legacy.id IS NOT NULL THEN ARRAY[legacy.id]
          ELSE ARRAY[]::uuid[] END AS "deliveryIds",
        'issued' AS "documentStatus"
      FROM "FinanceIssuedInvoice" invoice
      LEFT JOIN "SalesInvoiceSourceFinding" finding
        ON (finding."workspaceId", finding."projectId", finding."invoiceId") =
           (invoice."workspaceId", invoice."projectId", invoice.id)
      LEFT JOIN "FinanceDelivery" legacy
        ON (legacy."workspaceId", legacy."projectId", legacy.id) =
           (invoice."workspaceId", invoice."projectId", invoice."deliveryId")
      CROSS JOIN LATERAL (
        SELECT count(*) > 0 AS "hasAllocations",
          array_agg(DISTINCT source_order.id) AS "orderIds",
          array_agg(DISTINCT delivery.id) FILTER (WHERE delivery.id IS NOT NULL) AS "deliveryIds",
          array_agg(DISTINCT source_order."externalKey" ORDER BY source_order."externalKey") AS orders,
          array_agg(DISTINCT delivery."externalKey" ORDER BY delivery."externalKey")
            FILTER (WHERE delivery.id IS NOT NULL) AS deliveries,
          array_agg(DISTINCT 'SVC-' || upper(proof.id::text) ORDER BY 'SVC-' || upper(proof.id::text))
            FILTER (WHERE proof.id IS NOT NULL) AS services
        FROM "SalesInvoiceAllocation" allocation
        JOIN "FinanceSaleOrder" source_order
          ON (source_order."workspaceId", source_order."projectId", source_order.id) =
             (allocation."workspaceId", allocation."projectId", allocation."orderId")
        LEFT JOIN "FinanceDelivery" delivery
          ON (delivery."workspaceId", delivery."projectId", delivery.id) =
             (allocation."workspaceId", allocation."projectId", allocation."deliveryId")
        LEFT JOIN "SalesServiceProof" proof
          ON (proof."workspaceId", proof."projectId", proof.id) =
             (allocation."workspaceId", allocation."projectId", allocation."serviceProofId")
        WHERE (allocation."workspaceId", allocation."projectId", allocation."invoiceId") =
              (invoice."workspaceId", invoice."projectId", invoice.id)
      ) sources
      WHERE invoice."workspaceId" = ${scope.workspaceId}::uuid
        AND invoice."projectId" = ${scope.projectId}::uuid
      UNION ALL
      SELECT draft.id, 'Draft ' || upper(left(draft.id::text, 8)) AS reference,
        NULL::text AS "issuedOn", draft.snapshot->>'customerName' AS "customerName",
        draft.snapshot->>'currency' AS currency, draft.snapshot #>> '{totals,gross}' AS total,
        'verified' AS "sourceStatus",
        ARRAY(
          SELECT DISTINCT entry->>'orderReference' AS reference
          FROM jsonb_array_elements(draft.snapshot->'lines') entry
          ORDER BY reference
        ) AS "orderReferences",
        CASE WHEN jsonb_typeof(draft.snapshot->'deliverySources') = 'array'
          THEN ARRAY(
            SELECT DISTINCT source."externalKey"
            FROM "FinanceDelivery" source
            WHERE (source."workspaceId", source."projectId") =
                  (draft."workspaceId", draft."projectId")
              AND source.id::text IN (
                SELECT entry->>'deliveryId'
                FROM jsonb_array_elements(draft.snapshot->'deliverySources') entry
              )
            ORDER BY source."externalKey"
          )
          WHEN delivery.id IS NOT NULL THEN ARRAY[delivery."externalKey"]
          ELSE ARRAY[]::text[]
        END AS "deliveryReferences",
        CASE WHEN proof.id IS NOT NULL THEN ARRAY['SVC-' || upper(proof.id::text)]
          WHEN immediate.id IS NOT NULL THEN ARRAY(
            SELECT 'SVC-' || upper(source.id::text)
            FROM "SalesServiceProof" source
            WHERE (source."workspaceId", source."projectId", source."orderId") =
                  (immediate."workspaceId", immediate."projectId", immediate."orderId")
              AND source."performedOn" = immediate."soldOn"
            ORDER BY source.id
          )
          ELSE ARRAY[]::text[] END AS "serviceProofReferences",
        ARRAY(
          SELECT DISTINCT entry->>'orderId'
          FROM jsonb_array_elements(draft.snapshot->'lines') entry
          WHERE entry->>'orderId' IS NOT NULL
        ) AS "orderIds",
        CASE WHEN jsonb_typeof(draft.snapshot->'deliverySources') = 'array'
          THEN ARRAY(
            SELECT DISTINCT source.id
            FROM "FinanceDelivery" source
            WHERE (source."workspaceId", source."projectId") =
                  (draft."workspaceId", draft."projectId")
              AND source.id::text IN (
                SELECT entry->>'deliveryId'
                FROM jsonb_array_elements(draft.snapshot->'deliverySources') entry
              )
          )
          WHEN delivery.id IS NOT NULL THEN ARRAY[delivery.id]
          ELSE ARRAY[]::uuid[] END AS "deliveryIds",
        'draft' AS "documentStatus"
      FROM "SalesInvoiceDraft" draft
      LEFT JOIN "SalesImmediateSale" immediate
        ON (immediate."workspaceId", immediate."projectId", immediate.id) =
           (draft."workspaceId", draft."projectId", draft."immediateSaleId")
      LEFT JOIN "FinanceDelivery" delivery
        ON (delivery."workspaceId", delivery."projectId", delivery.id) =
           (draft."workspaceId", draft."projectId", COALESCE(draft."deliveryId", immediate."deliveryId"))
      LEFT JOIN "SalesServiceProof" proof
        ON (proof."workspaceId", proof."projectId", proof.id) =
           (draft."workspaceId", draft."projectId", draft."serviceProofId")
      WHERE draft."workspaceId" = ${scope.workspaceId}::uuid
        AND draft."projectId" = ${scope.projectId}::uuid AND draft.status = 'draft'
    ), matching AS (
      SELECT * FROM documents WHERE TRUE
      ${sourceStatus ? Prisma.sql`AND "sourceStatus" = ${sourceStatus}` : Prisma.empty}
      ${documentStatus ? Prisma.sql`AND "documentStatus" = ${documentStatus}` : Prisma.empty}
      ${orderId ? Prisma.sql`AND ${orderId} = ANY("orderIds")` : Prisma.empty}
      ${deliveryId ? Prisma.sql`AND ${deliveryId}::uuid = ANY("deliveryIds")` : Prisma.empty}
      ${search}
    )
    SELECT
      (SELECT count(*)::int FROM matching) AS total,
      COALESCE((
        SELECT jsonb_agg(to_jsonb(paged) - 'orderIds' - 'deliveryIds' ORDER BY ${sequence})
        FROM (
          SELECT * FROM matching ORDER BY ${sequence}
          OFFSET ${(page - 1) * pageSize} LIMIT ${pageSize}
        ) paged
      ), '[]'::jsonb) AS items
  `;
  return {
    items: (result?.items ?? []).map(({ serviceProofReferences, ...item }) => ({
      ...item,
      issuedOn: day.safeParse(item.issuedOn).data ?? null,
      ...(serviceProofReferences?.length && { serviceProofReferences }),
    })),
    total: result?.total ?? 0,
    page,
    pageSize,
  };
}
