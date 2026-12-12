import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  companyIdentityForPartner,
  requirePartnerIdentity,
} from "../crm/contract.ts";
import { DomainError } from "../../shared.ts";
import { salesInvoiceSettlement } from "../../../../../packages/schemas/src/sales-settlement.ts";
import { readIssuedInvoiceSettlements } from "../finance/contract.ts";
import { salesInvoiceSettlement as projectSettlement } from "./settlement.ts";

const kinds = ["offer", "order", "delivery", "invoice"] as const;
const cursor = z.object({ createdAt: z.iso.datetime(), id: z.uuid() });

export const partnerHistoryQuery = z
  .object({
    kind: z.enum(kinds),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    afterCreatedAt: z.iso.datetime().optional(),
    afterId: z.uuid().optional(),
  })
  .strict()
  .refine((value) => Boolean(value.afterCreatedAt) === Boolean(value.afterId));

export const partnerHistoryView = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      reference: z.string(),
      createdAt: z.iso.datetime(),
      state: z.string().nullable(),
      revision: z.number().int().nullable(),
      settlement: salesInvoiceSettlement.optional(),
    }),
  ),
  next: cursor.nullable(),
});

type HistoryRow = Omit<
  z.infer<typeof partnerHistoryView>["items"][number],
  "createdAt" | "settlement"
> & { createdAt: Date; financeId: string | null; documentTotal: string | null };

const offerReference = Prisma.sql`
  "FinanceSaleOffer" offer
    ON (offer."workspaceId", offer."projectId", offer.id) =
       (sale_order."workspaceId", sale_order."projectId", sale_order."offerId")`;
const offerJoin = Prisma.sql`LEFT JOIN ${offerReference}`;
const orderCompany = Prisma.sql`COALESCE(sale_order."releaseCompanyId", offer."companyId")`;

const orderJoin = Prisma.sql`
  JOIN "FinanceSaleOrder" sale_order
    ON (sale_order."workspaceId", sale_order."projectId", sale_order.id) =
       (delivery."workspaceId", delivery."projectId", delivery."orderId")`;

const records = {
  offer: Prisma.sql`
    SELECT offer.id, offer."externalKey" AS reference, offer."createdAt",
           CASE WHEN offer."acceptedAt" IS NOT NULL THEN 'accepted' END AS state,
           offer.revision, offer."workspaceId", offer."projectId", offer."companyId"
    FROM "FinanceSaleOffer" offer`,
  order: Prisma.sql`
    SELECT sale_order.id, sale_order."externalKey" AS reference,
           sale_order."createdAt", sale_order.status AS state,
           CASE WHEN sale_order.status = 'draft' THEN sale_order.version
             ELSE COALESCE((
               SELECT max(revision.revision) FROM "SalesOrderRevision" revision
               WHERE (revision."workspaceId", revision."projectId", revision."orderId") =
                     (sale_order."workspaceId", sale_order."projectId", sale_order.id)
             ), sale_order."releaseVersion")
           END AS revision,
           sale_order."workspaceId", sale_order."projectId", ${orderCompany} AS "companyId", sale_order."draftPartnerId"
    FROM "FinanceSaleOrder" sale_order LEFT JOIN ${offerReference}`,
  delivery: Prisma.sql`
    SELECT delivery.id, delivery."externalKey" AS reference,
           delivery."createdAt", NULL::text AS state,
           NULL::int AS revision, delivery."workspaceId", delivery."projectId", ${orderCompany} AS "companyId"
    FROM "FinanceDelivery" delivery ${orderJoin} ${offerJoin}`,
  invoice: Prisma.sql`
    SELECT DISTINCT invoice.id, invoice.number AS reference, invoice."createdAt",
           NULL::text AS state, NULL::int AS revision, invoice."workspaceId", invoice."projectId",
           ${orderCompany} AS "companyId", invoice."invoiceId" AS "financeId",
           invoice.snapshot->>'total' AS "documentTotal"
    FROM "FinanceIssuedInvoice" invoice
    JOIN LATERAL (
      SELECT delivery."orderId"
      FROM "FinanceDelivery" delivery
      WHERE (delivery."workspaceId", delivery."projectId", delivery.id) =
            (invoice."workspaceId", invoice."projectId", invoice."deliveryId")
      UNION
      SELECT allocation."orderId"
      FROM "SalesInvoiceAllocation" allocation
      WHERE (allocation."workspaceId", allocation."projectId", allocation."invoiceId") =
            (invoice."workspaceId", invoice."projectId", invoice.id)
    ) source ON TRUE
    JOIN "FinanceSaleOrder" sale_order
      ON (sale_order."workspaceId", sale_order."projectId", sale_order.id) =
         (invoice."workspaceId", invoice."projectId", source."orderId")
    ${offerJoin}`,
};

/** Sales-owned summaries for a selected partner, after Sales scope and module checks. */
export async function listPartnerHistory(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  input: unknown,
): Promise<z.infer<typeof partnerHistoryView>> {
  const query = partnerHistoryQuery.parse(input);
  const company = await companyIdentityForPartner(tx, scope, partnerId).catch(
    async (error) => {
      if (
        query.kind !== "order" ||
        !(error instanceof DomainError) ||
        error.status !== 404
      )
        throw error;
      await requirePartnerIdentity(tx, scope, partnerId);
      return null;
    },
  );
  const forPartner =
    query.kind === "order"
      ? Prisma.sql`(historical."draftPartnerId" = ${partnerId}::uuid
        ${company ? Prisma.sql`OR historical."companyId" = ${company.id}::uuid` : Prisma.empty})`
      : Prisma.sql`historical."companyId" = ${company?.id}::uuid`;
  const before = query.afterCreatedAt
    ? Prisma.sql`AND (historical."createdAt", historical.id) <
      (${query.afterCreatedAt}::timestamptz, ${query.afterId}::uuid)`
    : Prisma.empty;
  const settlementInputs =
    query.kind === "invoice"
      ? Prisma.sql`historical."financeId", historical."documentTotal"`
      : Prisma.sql`NULL::uuid AS "financeId", NULL::text AS "documentTotal"`;
  const rows = await tx.$queryRaw<HistoryRow[]>`
    SELECT historical.id, historical.reference, historical."createdAt", historical.state, historical.revision,
           ${settlementInputs}
    FROM (${records[query.kind]}) historical
    WHERE historical."workspaceId" = ${scope.workspaceId}::uuid
      AND historical."projectId" = ${scope.projectId}::uuid
      AND ${forPartner}
      ${before}
    ORDER BY historical."createdAt" DESC, historical.id DESC
    LIMIT ${query.limit + 1}
  `;
  const page = rows.slice(0, query.limit);
  const settlements = await readIssuedInvoiceSettlements(
    tx,
    scope,
    page.flatMap(({ financeId }) => (financeId ? [financeId] : [])),
  );
  const items = page.map(({ financeId, documentTotal, ...row }) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    ...(query.kind === "invoice" && {
      settlement: projectSettlement(settlements, financeId, documentTotal),
    }),
  }));
  const last = items.at(-1);
  const next =
    last && rows.length > query.limit
      ? { createdAt: last.createdAt, id: last.id }
      : null;
  return { items, next };
}
