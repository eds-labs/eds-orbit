import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  partnerHistoryQuery,
  type SalesPartnerDocumentKind,
  type SalesPartnerHistory,
  type SalesPartnerMetrics,
} from "../../../../../packages/schemas/src/sales-partner-history.ts";
import {
  companyIdentityForPartner,
  requirePartnerIdentity,
} from "../crm/contract.ts";
import {
  assertSalesInvoiceCorrectionRead,
  isCurrency,
  parseAmount,
  readIssuedInvoiceSettlements,
} from "../finance/contract.ts";
import { registeredCommercePartnerOrderSource } from "../../platform/modules/contributions.ts";
import { DomainError } from "../../shared.ts";
import { salesLineNet, salesLineTax } from "./line-amounts.ts";
import { releasedOrderLegacyDraftReference } from "./order-reference.ts";
import { salesInvoiceSettlement as projectSettlement } from "./settlement.ts";

export {
  partnerHistoryQuery,
  partnerHistoryView,
} from "../../../../../packages/schemas/src/sales-partner-history.ts";

const isoDay = z.iso.date();
const noOrderSource = Prisma.sql`NULL::text AS origin, NULL::jsonb AS commerce`;

type HistoryItem = SalesPartnerHistory["items"][number];
type HistoryRow = Pick<
  HistoryItem,
  "id" | "reference" | "state" | "revision"
> & {
  kind: SalesPartnerDocumentKind;
  draftReference: string | null;
  createdAt: Date;
  documentDate: string;
  financeId: string | null;
  documentTotal: string | null;
  originalInvoiceId: string | null;
  origin: NonNullable<HistoryItem["origin"]> | null;
  commerce: NonNullable<HistoryItem["commerce"]> | null;
};

export async function resolveSalesHistoryPartner(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
) {
  await requirePartnerIdentity(tx, scope, partnerId);
  const company = await companyIdentityForPartner(tx, scope, partnerId).catch(
    (error: unknown) => {
      if (error instanceof DomainError && error.status === 404) return null;
      throw error;
    },
  );
  return { partnerId, companyId: company?.id ?? null };
}

type Partner = Awaited<ReturnType<typeof resolveSalesHistoryPartner>>;

function partnerOrders(scope: Scope, partner: Partner) {
  return Prisma.sql`
    SELECT sale.id, sale."externalKey", sale."createdAt", sale.status,
           sale.version, sale."releaseVersion", sale."noChargeReplacement",
           sale."draftSnapshot", sale."draftReference", sale."draftRequestId",
           sale."offerId", sale."immediateSale", offer."acceptedAt",
           COALESCE(sale."releaseSnapshot" ->> 'currency',
                    offer.snapshot ->> 'currency') AS currency
    FROM "FinanceSaleOrder" sale
    LEFT JOIN "FinanceSaleOffer" offer
      ON (offer."workspaceId", offer."projectId", offer.id) =
         (sale."workspaceId", sale."projectId", sale."offerId")
    WHERE sale."workspaceId" = ${scope.workspaceId}::uuid
      AND sale."projectId" = ${scope.projectId}::uuid
      AND (
        sale."draftPartnerId" = ${partner.partnerId}::uuid OR (
          sale."draftPartnerId" IS NULL AND
          COALESCE(sale."releaseCompanyId", offer."companyId") = ${partner.companyId}::uuid
        )
      )
  `;
}

function partnerDeliveries(scope: Scope) {
  // A grouped delivery belongs to the customer only when all its retained
  // source orders, including the header order, belong to that customer.
  return Prisma.sql`
    SELECT delivery.id, delivery."orderId", delivery."externalKey",
           delivery."createdAt", delivery."deliveredOn", delivery.lines
    FROM "FinanceDelivery" delivery
    JOIN partner_orders sale ON sale.id = delivery."orderId"
    WHERE delivery."workspaceId" = ${scope.workspaceId}::uuid
      AND delivery."projectId" = ${scope.projectId}::uuid
      AND NOT EXISTS (
        SELECT 1 FROM "SalesDeliverySource" source
        WHERE (source."workspaceId", source."projectId", source."deliveryId") =
              (delivery."workspaceId", delivery."projectId", delivery.id)
          AND NOT EXISTS (SELECT 1 FROM partner_orders sale WHERE sale.id = source."orderId")
      )
  `;
}

function partnerInvoices(scope: Scope) {
  // Semijoins admit a collective invoice once even when several deliveries
  // and order lines qualify. Old invoices can use their retained delivery ID.
  return Prisma.sql`
    SELECT invoice.id, invoice.number, invoice."createdAt", invoice.snapshot, invoice."invoiceId"
    FROM "FinanceIssuedInvoice" invoice
    WHERE invoice."workspaceId" = ${scope.workspaceId}::uuid
      AND invoice."projectId" = ${scope.projectId}::uuid
      AND (
        (invoice."deliveryId" IS NOT NULL AND EXISTS (
          SELECT 1 FROM partner_deliveries delivery WHERE delivery.id = invoice."deliveryId"
        )) OR (
          invoice."deliveryId" IS NULL AND EXISTS (
            SELECT 1 FROM "SalesInvoiceAllocation" allocation
            JOIN partner_orders sale ON sale.id = allocation."orderId"
            WHERE (allocation."workspaceId", allocation."projectId", allocation."invoiceId") =
                  (invoice."workspaceId", invoice."projectId", invoice.id)
          )
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM "SalesInvoiceAllocation" allocation
        WHERE (allocation."workspaceId", allocation."projectId", allocation."invoiceId") =
              (invoice."workspaceId", invoice."projectId", invoice.id)
          AND (
            NOT EXISTS (SELECT 1 FROM partner_orders sale WHERE sale.id = allocation."orderId")
            OR (allocation."deliveryId" IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM partner_deliveries delivery WHERE delivery.id = allocation."deliveryId"
            ))
          )
      )
  `;
}

function matches(query: string, value: Prisma.Sql) {
  return Prisma.sql`strpos(lower(${value}), lower(${query})) > 0`;
}

function snapshotLinesMatch(query: string, lines: Prisma.Sql) {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(${lines}) = 'array' THEN ${lines} ELSE '[]'::jsonb END
    ) AS line(value)
    WHERE ${matches(query, Prisma.sql`line.value ->> 'description'`)}
       OR ${matches(query, Prisma.sql`line.value ->> 'articleName'`)}
  )`;
}

function calendarDate(timestamp: Prisma.Sql, timezone: string) {
  return Prisma.sql`to_char(timezone(${timezone}, ${timestamp}), 'YYYY-MM-DD')`;
}

function filterSearch(
  q: string | undefined,
  reference: Prisma.Sql,
  linesMatch: (value: string) => Prisma.Sql,
) {
  if (!q) return Prisma.empty;
  return Prisma.sql`AND (${matches(q, reference)} OR ${linesMatch(q)})`;
}

async function canReadCorrections(tx: DbTx, scope: Scope) {
  try {
    await assertSalesInvoiceCorrectionRead(tx, scope);
    return true;
  } catch (error) {
    if (error instanceof DomainError && [403, 404, 409].includes(error.status))
      return false;
    throw error;
  }
}

/** Sales-owned summaries for the selected canonical partner. */
export async function listPartnerHistory(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  input: unknown,
): Promise<SalesPartnerHistory> {
  const query = partnerHistoryQuery.parse(input);
  const mixed = query.kind === "all";
  const detailed =
    mixed || query.kind === "correction" || query.details === "1";
  const sourceFiltered = Boolean(
    query.origin || query.channelId || query.externalOrderNumber,
  );
  const requested = (kind: SalesPartnerDocumentKind) =>
    (mixed || query.kind === kind) && (!sourceFiltered || kind === "order");
  const source = requested("order")
    ? await registeredCommercePartnerOrderSource()?.(tx, scope, { partnerId })
    : null;
  if (sourceFiltered && !source)
    throw new DomainError("SALES_ORDER_SOURCE_UNAVAILABLE", 403);
  const partner = await resolveSalesHistoryPartner(tx, scope, partnerId);
  const includeCorrections =
    requested("correction") && (await canReadCorrections(tx, scope));
  const invoices = requested("invoice") || includeCorrections;
  const deliveries = requested("delivery") || invoices;
  const timezone =
    detailed || query.from || query.to
      ? ((
          await tx.project.findFirst({
            where: { workspaceId: scope.workspaceId, id: scope.projectId },
            select: { timezone: true },
          })
        )?.timezone ?? "UTC")
      : "UTC";

  const rowsFrom: Prisma.Sql[] = [];
  if (requested("offer")) {
    const offerState = detailed
      ? Prisma.sql`
          CASE
            WHEN offer."acceptedAt" IS NOT NULL THEN 'accepted'
            WHEN offer."rejectedAt" IS NOT NULL THEN 'rejected'
            WHEN EXISTS (
              SELECT 1 FROM "FinanceSaleOffer" successor
              WHERE (successor."workspaceId", successor."projectId", successor."externalKey") =
                    (offer."workspaceId", offer."projectId", offer."externalKey")
                AND successor.revision > offer.revision
            ) THEN 'superseded'
            WHEN offer."managedLifecycle" AND offer."releasedAt" IS NULL THEN 'draft'
            WHEN offer."validThrough" < ${new Date().toISOString().slice(0, 10)}::date THEN 'expired'
            ELSE 'released'
          END`
      : Prisma.sql`CASE WHEN offer."acceptedAt" IS NOT NULL THEN 'accepted' END`;
    rowsFrom.push(Prisma.sql`
      SELECT 'offer' AS kind, offer.id, offer."externalKey" AS reference, offer."createdAt",
             ${offerState} AS state, offer.revision,
             ${calendarDate(Prisma.sql`offer."createdAt"`, timezone)} AS "documentDate",
             NULL::uuid AS "financeId", NULL::text AS "documentTotal", NULL::uuid AS "originalInvoiceId",
             NULL::text AS "draftReference", ${noOrderSource}
      FROM "FinanceSaleOffer" offer
      WHERE offer."workspaceId" = ${scope.workspaceId}::uuid
        AND offer."projectId" = ${scope.projectId}::uuid
        AND offer."companyId" = ${partner.companyId}::uuid
        ${filterSearch(query.q, Prisma.sql`offer."externalKey"`, (q) =>
          snapshotLinesMatch(q, Prisma.sql`offer.snapshot -> 'lines'`),
        )}
    `);
  }
  if (requested("order")) {
    // Native evidence distinguishes Orbit orders from orders of unknown origin.
    const orderSource = source
      ? Prisma.sql`
      COALESCE(source_order.origin, CASE
        WHEN sale."offerId" IS NOT NULL OR sale."immediateSale" OR EXISTS (
          SELECT 1 FROM "SalesOrderReview" review
          WHERE review."workspaceId" = ${scope.workspaceId}::uuid
            AND review."projectId" = ${scope.projectId}::uuid
            AND review."orderId" = sale.id
            AND review."sourceKey" IS NULL
            AND review.source ->> 'kind' = 'orbit'
        ) THEN 'orbit'
      END) AS origin,
      CASE WHEN source_order."orderId" IS NOT NULL THEN jsonb_build_object(
        'origin', source_order.origin,
        'externalOrderNumber', source_order."externalOrderNumber",
        'channelId', source_order."channelId",
        'channelName', source_order."channelName"
      ) END AS commerce
    `
      : noOrderSource;
    rowsFrom.push(Prisma.sql`
      SELECT 'order' AS kind, sale.id, sale."externalKey" AS reference, sale."createdAt", sale.status AS state,
             CASE WHEN sale.status = 'draft' THEN sale.version
               ELSE COALESCE((
                 SELECT max(revision.revision) FROM "SalesOrderRevision" revision
                 WHERE revision."workspaceId" = ${scope.workspaceId}::uuid
                   AND revision."projectId" = ${scope.projectId}::uuid
                   AND revision."orderId" = sale.id
               ), sale."releaseVersion") END AS revision,
             ${calendarDate(Prisma.sql`sale."createdAt"`, timezone)} AS "documentDate",
             NULL::uuid AS "financeId", NULL::text AS "documentTotal", NULL::uuid AS "originalInvoiceId",
             CASE WHEN sale.status = 'draft' THEN sale."draftReference" END AS "draftReference",
             ${orderSource}
      FROM partner_orders sale
      ${source ? Prisma.sql`LEFT JOIN (${source}) source_order ON source_order."orderId" = sale.id` : Prisma.empty}
      WHERE TRUE ${filterSearch(
        query.q,
        Prisma.sql`sale."externalKey"`,
        (q) => Prisma.sql`
        ${matches(q, Prisma.sql`sale."draftReference"`)}
        OR ${matches(q, releasedOrderLegacyDraftReference)}
        ${source ? Prisma.sql`OR ${matches(q, Prisma.sql`source_order."externalOrderNumber"`)}` : Prisma.empty}
        OR (sale.status = 'draft' AND ${snapshotLinesMatch(q, Prisma.sql`sale."draftSnapshot" -> 'lines'`)})
        OR EXISTS (
          SELECT 1 FROM "FinanceSaleLine" line
          WHERE line."workspaceId" = ${scope.workspaceId}::uuid
            AND line."projectId" = ${scope.projectId}::uuid
            AND line."orderId" = sale.id
            AND (${matches(q, Prisma.sql`line.description`)} OR ${matches(q, Prisma.sql`line."articleName"`)})
        )
      `,
      )}
    `);
  }
  if (requested("delivery")) {
    rowsFrom.push(Prisma.sql`
      SELECT 'delivery' AS kind, delivery.id, delivery."externalKey" AS reference, delivery."createdAt",
             ${detailed ? "posted" : null}::text AS state, NULL::int AS revision,
             to_char(delivery."deliveredOn", 'YYYY-MM-DD') AS "documentDate",
             NULL::uuid AS "financeId", NULL::text AS "documentTotal", NULL::uuid AS "originalInvoiceId",
             NULL::text AS "draftReference", ${noOrderSource}
      FROM partner_deliveries delivery
      WHERE TRUE ${filterSearch(
        query.q,
        Prisma.sql`delivery."externalKey"`,
        (q) => Prisma.sql`
        EXISTS (
          SELECT 1 FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(delivery.lines) = 'array' THEN delivery.lines ELSE '[]'::jsonb END
          ) AS position(value)
          JOIN "FinanceSaleLine" line
            ON line.id = CASE WHEN pg_input_is_valid(position.value ->> 'lineId', 'uuid')
                THEN (position.value ->> 'lineId')::uuid END
            AND line."orderId"::text =
                COALESCE(lower(position.value ->> 'orderId'), delivery."orderId"::text)
          WHERE line."workspaceId" = ${scope.workspaceId}::uuid
            AND line."projectId" = ${scope.projectId}::uuid
            AND (
              line."orderId" = delivery."orderId" OR EXISTS (
                SELECT 1 FROM "SalesDeliverySource" source
                WHERE source."workspaceId" = ${scope.workspaceId}::uuid
                  AND source."projectId" = ${scope.projectId}::uuid
                  AND source."deliveryId" = delivery.id AND source."orderId" = line."orderId"
              )
            )
            AND (${matches(q, Prisma.sql`line.description`)} OR ${matches(q, Prisma.sql`line."articleName"`)})
        )
      `,
      )}
    `);
  }
  if (requested("invoice")) {
    rowsFrom.push(Prisma.sql`
      SELECT 'invoice' AS kind, invoice.id, invoice.number AS reference, invoice."createdAt",
             ${detailed ? "issued" : null}::text AS state, NULL::int AS revision,
             CASE WHEN invoice.snapshot->>'issueDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                    AND pg_input_is_valid(invoice.snapshot->>'issueDate', 'date')
                  THEN invoice.snapshot->>'issueDate'
                  ELSE ${calendarDate(Prisma.sql`invoice."createdAt"`, timezone)}
             END AS "documentDate",
             invoice."invoiceId" AS "financeId", invoice.snapshot->>'total' AS "documentTotal",
             NULL::uuid AS "originalInvoiceId", NULL::text AS "draftReference", ${noOrderSource}
      FROM partner_invoices invoice
      WHERE TRUE ${filterSearch(query.q, Prisma.sql`invoice.number`, (q) =>
        snapshotLinesMatch(q, Prisma.sql`invoice.snapshot -> 'lines'`),
      )}
    `);
  }
  if (includeCorrections) {
    rowsFrom.push(Prisma.sql`
      SELECT 'correction' AS kind, correction.id, correction.number AS reference, correction."createdAt",
             'issued' AS state, NULL::int AS revision,
             to_char(correction."issueDate", 'YYYY-MM-DD') AS "documentDate",
             NULL::uuid AS "financeId", NULL::text AS "documentTotal", correction."originalInvoiceId",
             NULL::text AS "draftReference", ${noOrderSource}
      FROM "SalesInvoiceCorrection" correction
      JOIN partner_invoices invoice ON invoice.id = correction."originalInvoiceId"
      WHERE correction."workspaceId" = ${scope.workspaceId}::uuid
        AND correction."projectId" = ${scope.projectId}::uuid
        ${filterSearch(
          query.q,
          Prisma.sql`correction.number`,
          (q) => Prisma.sql`
          ${matches(q, Prisma.sql`invoice.number`)} OR ${snapshotLinesMatch(q, Prisma.sql`correction.lines`)}
        `,
        )}
    `);
  }
  if (!rowsFrom.length) return { items: [], next: null };

  const after =
    query.afterCreatedAt && query.afterId
      ? mixed
        ? Prisma.sql`AND ("createdAt", id, kind) <
          (${query.afterCreatedAt}::timestamptz, ${query.afterId}::uuid, ${query.afterKind}::text)`
        : Prisma.sql`AND ("createdAt", id) <
          (${query.afterCreatedAt}::timestamptz, ${query.afterId}::uuid)`
      : Prisma.empty;
  const rows = await tx.$queryRaw<HistoryRow[]>`
    WITH partner_orders AS (${partnerOrders(scope, partner)})
    ${deliveries ? Prisma.sql`, partner_deliveries AS (${partnerDeliveries(scope)})` : Prisma.empty}
    ${invoices ? Prisma.sql`, partner_invoices AS (${partnerInvoices(scope)})` : Prisma.empty}
    SELECT * FROM (${Prisma.join(rowsFrom, " UNION ALL ")}) historical
    WHERE TRUE
      ${query.origin ? Prisma.sql`AND origin = ${query.origin}` : Prisma.empty}
      ${query.channelId ? Prisma.sql`AND commerce ->> 'channelId' = ${query.channelId}` : Prisma.empty}
      ${
        query.externalOrderNumber
          ? Prisma.sql`AND ${matches(query.externalOrderNumber, Prisma.sql`commerce ->> 'externalOrderNumber'`)}`
          : Prisma.empty
      }
      ${query.from ? Prisma.sql`AND "documentDate" >= ${query.from}` : Prisma.empty}
      ${query.to ? Prisma.sql`AND "documentDate" <= ${query.to}` : Prisma.empty}
      ${after}
    ORDER BY "createdAt" DESC, id DESC, kind DESC
    LIMIT ${query.limit + 1}
  `;

  const page = rows.slice(0, query.limit);
  const settlements = await readIssuedInvoiceSettlements(
    tx,
    scope,
    page.flatMap(({ financeId }) => (financeId ? [financeId] : [])),
  );
  const items = page.map(
    ({
      kind,
      draftReference,
      financeId,
      documentTotal,
      documentDate,
      originalInvoiceId,
      origin,
      commerce,
      ...row
    }): HistoryItem => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
      ...(draftReference && { draftReference }),
      ...(origin && { origin }),
      ...(commerce && { commerce }),
      ...(detailed && {
        kind,
        documentDate: isoDay.safeParse(documentDate).data,
      }),
      ...(kind === "correction" && originalInvoiceId && { originalInvoiceId }),
      ...(kind === "invoice" && {
        settlement: projectSettlement(settlements, financeId, documentTotal),
      }),
    }),
  );
  const last = items.at(-1);
  const next =
    last && rows.length > query.limit
      ? {
          createdAt: last.createdAt,
          id: last.id,
          ...(mixed && { kind: last.kind }),
        }
      : null;
  return { items, next };
}

type CommittedLine = {
  orderId: string;
  currency: string | null;
  quantity: string;
  unitNet: string;
  taxBasisPoints: number;
};

/** Current effective gross commitment, using the fixed Sales price and AP03 rounding. */
export async function readSalesPartnerOrderVolume(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
): Promise<SalesPartnerMetrics["orderVolume"]> {
  const partner = await resolveSalesHistoryPartner(tx, scope, partnerId);
  const lines = await tx.$queryRaw<CommittedLine[]>`
    WITH partner_orders AS (${partnerOrders(scope, partner)})
    SELECT sale.id AS "orderId", sale.currency, (line.quantity - line.canceled)::text AS quantity,
           line."unitNet", line."taxBasisPoints"
    FROM partner_orders sale
    JOIN "FinanceSaleLine" line ON line."orderId" = sale.id
    WHERE line."workspaceId" = ${scope.workspaceId}::uuid
      AND line."projectId" = ${scope.projectId}::uuid
      AND sale.status IN ('open', 'closed')
      AND (sale."releaseVersion" IS NOT NULL OR sale."acceptedAt" IS NOT NULL)
      AND NOT sale."noChargeReplacement"
      AND line.quantity > line.canceled
  `;

  const totals = new Map<string, bigint>();
  const orders = new Map<string, { currency: string; micros: bigint }>();
  const unavailable = new Set<string>();
  for (const {
    orderId,
    currency,
    quantity,
    unitNet,
    taxBasisPoints,
  } of lines) {
    if (!currency || !isCurrency(currency) || unavailable.has(orderId))
      continue;
    try {
      const price = parseAmount(unitNet, currency);
      if (price < 0n || taxBasisPoints < 0 || taxBasisPoints > 10_000) {
        unavailable.add(orderId);
        continue;
      }
      const net = salesLineNet(currency, price, quantity);
      const gross = net + salesLineTax(net, taxBasisPoints, currency);
      orders.set(orderId, {
        currency,
        micros: (orders.get(orderId)?.micros ?? 0n) + gross,
      });
    } catch (error) {
      // Unverifiable legacy price text cannot contribute a partial order total.
      if (!(error instanceof DomainError) || error.status !== 422) throw error;
      unavailable.add(orderId);
    }
  }
  for (const [orderId, { currency, micros }] of orders) {
    if (!unavailable.has(orderId))
      totals.set(currency, (totals.get(currency) ?? 0n) + micros);
  }
  return [...totals]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, micros]) => ({
      currency,
      grossMicros: micros.toString(),
    }));
}
