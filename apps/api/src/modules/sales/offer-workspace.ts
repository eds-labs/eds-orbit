import { positionArticleNumbers } from "./position-article-numbers.ts";
import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesOfferDetailMeta,
  salesOfferListQuery,
  type SalesOfferList,
  type SalesOfferListItem,
  type SalesOfferSort,
} from "../../../../../packages/schemas/src/sales-offer-list.ts";
import { DomainError } from "../../shared.ts";
import { offerDeliveryDetails } from "./delivery-details.ts";
import { requireModule } from "./gate.ts";
import { salesLineTotals } from "./line-amounts.ts";
import { offerLifecycleStatus } from "./offer-lifecycle.ts";
import { offerSnapshot } from "./service.ts";
import { offerAppliedPrice, readOfferPriceEvidence } from "./offer-prices.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { CONDITIONS_READ, PRICING_READ } from "./permissions.ts";
import { projectAppliedSalesPrice } from "./order-draft-prices.ts";

export const salesOfferDetailView = salesOfferDetailMeta.extend({
  snapshot: offerSnapshot,
  appliedPrices: z.array(offerAppliedPrice).optional(),
  articleNumbers: z.array(z.string().nullable()).max(100).optional(),
});

const sortColumns: Record<SalesOfferSort, Prisma.Sql> = {
  reference: Prisma.sql`lower(reference)`,
  customerName: Prisma.sql`lower("customerName")`,
  revision: Prisma.sql`revision`,
  status: Prisma.sql`status`,
  validThrough: Prisma.sql`"validThrough"`,
  updatedAt: Prisma.sql`"updatedAt"`,
};

const recipientName = Prisma.sql`
  CASE WHEN jsonb_typeof(offer.snapshot #> '{recipient,name}') = 'string'
       THEN left(offer.snapshot #>> '{recipient,name}', 500)
  END
`;

const emptyCounts = {
  all: 0,
  draft: 0,
  released: 0,
  accepted: 0,
  rejected: 0,
  expired: 0,
  superseded: 0,
};

type OfferListRow = Omit<
  SalesOfferListItem,
  "validThrough" | "createdAt" | "updatedAt"
> & {
  validThrough: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type OfferPageRow = (OfferListRow | { [K in keyof OfferListRow]: null }) & {
  counts: SalesOfferList["counts"];
};

function listItem(row: OfferListRow): SalesOfferListItem {
  return {
    id: row.id,
    reference: row.reference,
    customerName: row.customerName,
    revision: row.revision,
    status: row.status,
    validThrough: row.validThrough?.toISOString().slice(0, 10) ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listSalesOffers(
  tx: DbTx,
  s: Scope,
  raw: unknown,
): Promise<SalesOfferList> {
  await requireModule(tx, s);
  const { q, status, sort, direction, page, pageSize } =
    salesOfferListQuery.parse(raw);
  const search = q ? `%${q.replace(/[\\%_]/gu, "\\$&")}%` : null;
  const searchFilter =
    search === null
      ? Prisma.empty
      : Prisma.sql`AND (offer."externalKey" ILIKE ${search}
                OR (${recipientName}) ILIKE ${search})`;
  const statusFilter = status
    ? Prisma.sql`WHERE status = ${status}`
    : Prisma.empty;
  const orderDirection =
    direction === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const sequence = Prisma.sql`${sortColumns[sort]} ${orderDirection} NULLS LAST, id`;
  const today = new Date().toISOString().slice(0, 10);
  // Match offerLifecycleStatus so filters, facets and pagination use the same
  // revision state as the actual record, even when search excludes its successor.
  const rows = await tx.$queryRaw<OfferPageRow[]>`
    WITH classified AS (
      SELECT offer.id, offer."externalKey" AS reference, offer.revision,
             ${recipientName} AS "customerName",
             offer."validThrough", offer."createdAt",
             GREATEST(offer."createdAt", offer."releasedAt", offer."rejectedAt", offer."acceptedAt") AS "updatedAt",
             CASE
               WHEN offer."acceptedAt" IS NOT NULL THEN 'accepted'
               WHEN offer."rejectedAt" IS NOT NULL THEN 'rejected'
               WHEN EXISTS (
                 SELECT 1 FROM "FinanceSaleOffer" newer
                 WHERE (newer."workspaceId", newer."projectId", newer."externalKey") =
                       (offer."workspaceId", offer."projectId", offer."externalKey")
                   AND newer.revision > offer.revision
               ) THEN 'superseded'
               WHEN offer."managedLifecycle" AND offer."releasedAt" IS NULL THEN 'draft'
               WHEN offer."validThrough" < ${today}::date THEN 'expired'
               ELSE 'released'
             END AS status
      FROM "FinanceSaleOffer" offer
      WHERE offer."workspaceId" = ${s.workspaceId}::uuid
        AND offer."projectId" = ${s.projectId}::uuid
        ${searchFilter}
    ),
    counts AS (
      SELECT jsonb_build_object(
        'all', count(*)::int,
        'draft', (count(*) FILTER (WHERE status = 'draft'))::int,
        'released', (count(*) FILTER (WHERE status = 'released'))::int,
        'accepted', (count(*) FILTER (WHERE status = 'accepted'))::int,
        'rejected', (count(*) FILTER (WHERE status = 'rejected'))::int,
        'expired', (count(*) FILTER (WHERE status = 'expired'))::int,
        'superseded', (count(*) FILTER (WHERE status = 'superseded'))::int
      ) AS counts
      FROM classified
    ),
    page AS (
      SELECT * FROM classified ${statusFilter}
      ORDER BY ${sequence}
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    )
    SELECT page.*, counts.counts
    FROM counts LEFT JOIN page ON TRUE
    ORDER BY ${sequence}
  `;
  const counts = rows[0]?.counts ?? emptyCounts;
  return {
    items: rows
      .filter(
        (row): row is OfferListRow & { counts: typeof counts } =>
          row.id !== null,
      )
      .map(listItem),
    total: counts[status ?? "all"],
    page,
    pageSize,
    counts,
  };
}

export async function readSalesOffer(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
  const phases = {
    acceptedAt: true,
    releasedAt: true,
    rejectedAt: true,
    managedLifecycle: true,
    validThrough: true,
    createdAt: true,
    revision: true,
    id: true,
  } as const;
  const offer = await tx.financeSaleOffer.findFirst({
    where: { ...tenant, id },
    select: { ...phases, externalKey: true, companyId: true, snapshot: true },
  });
  if (!offer) throw new DomainError("NOT_FOUND", 404);

  const parsed = offerSnapshot.safeParse(offer.snapshot);
  if (!parsed.success) throw new DomainError("OFFER_SNAPSHOT_INVALID", 409);
  const snapshot = parsed.data;
  const revisions = await tx.financeSaleOffer.findMany({
    where: { ...tenant, externalKey: offer.externalKey },
    select: phases,
    orderBy: { revision: "desc" },
    take: 100,
  });
  const latest = revisions[0]?.revision ?? offer.revision;
  const asOf = new Date();
  const order = await tx.financeSaleOrder.findFirst({
    where: { ...tenant, offerId: id },
    select: { id: true },
  });
  const updatedAt = new Date(
    Math.max(
      offer.createdAt.getTime(),
      offer.acceptedAt?.getTime() ?? 0,
      offer.releasedAt?.getTime() ?? 0,
      offer.rejectedAt?.getTime() ?? 0,
    ),
  );
  const appliedPrices = can(s, PRICING_READ)
    ? Object.entries(await readOfferPriceEvidence(tx, s, id)).map(([lineId, evidence]) => ({
        id: lineId, ...projectAppliedSalesPrice(evidence, can(s, CONDITIONS_READ)),
      }))
    : [];
  const articleNumber = await positionArticleNumbers(tx, s, snapshot.lines);
  return {
    articleNumbers: snapshot.lines.map((line) => articleNumber(line) ?? null),
    ...(appliedPrices.length > 0 && { appliedPrices }),
    ...listItem({
      ...offer,
      reference: offer.externalKey,
      customerName: snapshot.recipient.name,
      status: offerLifecycleStatus(offer, latest > offer.revision, asOf),
      updatedAt,
    }),
    externalKey: offer.externalKey,
    companyId: offer.companyId,
    snapshot,
    releasedAt: offer.releasedAt?.toISOString() ?? null,
    acceptedAt: offer.acceptedAt?.toISOString() ?? null,
    rejectedAt: offer.rejectedAt?.toISOString() ?? null,
    orderId: order?.id ?? null,
    deliveryDetails: await offerDeliveryDetails(tx, s, id),
    revisions: revisions.map((row) => ({
      id: row.id,
      revision: row.revision,
      status: offerLifecycleStatus(row, latest > row.revision, asOf),
      createdAt: row.createdAt.toISOString(),
    })),
    amounts: snapshot.amounts ?? salesLineTotals(snapshot),
  };
}
