import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  purchasingPriceCsvRows,
  type PurchasingPriceCatalogItem,
  type PurchasingPriceQuery,
  type PurchasingPriceSelection,
} from "../../../../../packages/schemas/src/purchasing-price-changes.ts";
import { purchasingPriceCatalogArticles } from "../inventory/contract.ts";
import { partnerIdentityProjection } from "../crm/contract.ts";
import { DomainError } from "../../shared.ts";
import { knownCurrency, projectSourcePrice } from "./prices.ts";

type CatalogRow = Parameters<typeof projectSourcePrice>[0] &
  Omit<PurchasingPriceCatalogItem, "price" | "sourceVersion"> & {
    sourceRevision: number;
    publicationReason: string | null;
    editionId: string | null;
    editionCode: string | null;
    editionName: string | null;
    editionRevision: number | null;
  };

export async function purchasingPriceCatalog(
  tx: DbTx,
  scope: Scope,
  query: PurchasingPriceQuery,
  { page, pageSize, ids }: { page: number; pageSize: number; ids?: string[] },
) {
  const {
    asOf,
    q,
    articleId,
    supplierId,
    listCode,
    currency,
    unitCode,
    status,
  } = query;
  if (currency) knownCurrency(currency);
  const articles = await purchasingPriceCatalogArticles(tx, scope, query);
  const on = new Date(`${asOf}T00:00:00.000Z`);
  const rows = await tx.$queryRaw<(CatalogRow & { total: number })[]>`
    WITH ranked AS (
      SELECT price.*, source.version AS "sourceRevision",
        source."supplierId", partner.name AS "supplierName", source."supplierSku",
        article.id AS "articleId", article.name AS "articleName", article.sku,
        article."itemGroupId",
        source.active AND supplier.active AND article.lifecycle <> 'archived' AS "sourceActive",
        row_number() OVER (
          PARTITION BY price."sourceId", price.currency, price."unitCode"
          ORDER BY (price."validFrom" <= ${on}::date) DESC,
            price."validFrom" DESC, price."sourceVersion" DESC
        ) AS rank
      FROM "PurchasingSupplierSource" source
      JOIN (${articles}) article ON article.id = source."articleId"
      JOIN "PurchasingSupplier" supplier
        ON (supplier."workspaceId", supplier."projectId", supplier.id)
         = (source."workspaceId", source."projectId", source."supplierId")
      JOIN (${partnerIdentityProjection(scope)}) partner ON partner.id = supplier."partnerId"
      JOIN "PurchasingSourcePrice" price
        ON (price."workspaceId", price."projectId", price."sourceId")
         = (source."workspaceId", source."projectId", source.id)
      WHERE source."workspaceId" = ${scope.workspaceId}::uuid
        AND source."projectId" = ${scope.projectId}::uuid
        ${
          q
            ? Prisma.sql`AND (strpos(lower(article.sku), lower(${q})) > 0
          OR strpos(lower(article.name), lower(${q})) > 0
          OR strpos(lower(source."supplierSku"), lower(${q})) > 0
          OR strpos(lower(partner.name), lower(${q})) > 0)`
            : Prisma.empty
        }
        ${articleId ? Prisma.sql`AND article.id = ${articleId}::uuid` : Prisma.empty}
        ${supplierId ? Prisma.sql`AND supplier.id = ${supplierId}::uuid` : Prisma.empty}
        ${currency ? Prisma.sql`AND price.currency = ${currency}` : Prisma.empty}
        ${unitCode ? Prisma.sql`AND price."unitCode" = ${unitCode}` : Prisma.empty}
    ), matching AS (
      SELECT ranked.*,
        edition.id AS "editionId", edition.code AS "editionCode",
        edition.name AS "editionName", edition.revision AS "editionRevision",
        CASE
          WHEN NOT ranked."sourceActive" THEN 'archived'
          WHEN ranked."validFrom" > ${on}::date THEN 'future'
          WHEN ranked.rank <> 1 OR ranked."validUntil" < ${on}::date THEN 'historical'
          ELSE 'current'
        END AS status
      FROM ranked
      LEFT JOIN "PurchasingPriceListEntry" entry
        ON (entry."workspaceId", entry."projectId", entry."sourceId", entry."priceId")
         = (ranked."workspaceId", ranked."projectId", ranked."sourceId", ranked.id)
      LEFT JOIN "PurchasingPriceListEdition" edition
        ON (edition."workspaceId", edition."projectId", edition."supplierId", edition.id)
         = (entry."workspaceId", entry."projectId", entry."supplierId", entry."editionId")
      WHERE true
        ${listCode ? Prisma.sql`AND edition.code = ${listCode}` : Prisma.empty}
        ${ids ? Prisma.sql`AND ranked.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})` : Prisma.empty}
    ), filtered AS (
      SELECT * FROM matching ${status ? Prisma.sql`WHERE status = ${status}` : Prisma.empty}
    )
    SELECT result.*, tally.total
    FROM (SELECT count(*)::int AS total FROM filtered) AS tally
    LEFT JOIN LATERAL (
      SELECT * FROM filtered ORDER BY "validFrom" DESC, "sourceVersion" DESC, id ASC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    ) AS result ON true
    ORDER BY result."validFrom" DESC, result."sourceVersion" DESC, result.id ASC
  `;
  const pageRows = rows.filter(({ id }) => id !== null);
  const actors = pageRows.length
    ? await tx.auditEvent.findMany({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          action: "purchasing.source.price_appended",
          resourceId: { in: pageRows.map(({ id }) => id) },
        },
        select: { resourceId: true, actorId: true },
      })
    : [];
  const actorByPrice = new Map(
    actors.map(({ resourceId, actorId }) => [resourceId, actorId]),
  );
  return {
    items: pageRows.map((row): PurchasingPriceCatalogItem => ({
      supplierId: row.supplierId,
      supplierName: row.supplierName,
      sourceId: row.sourceId,
      sourceVersion: row.sourceRevision,
      articleId: row.articleId,
      articleName: row.articleName,
      sku: row.sku,
      supplierSku: row.supplierSku,
      itemGroupId: row.itemGroupId,
      status: row.status,
      price: {
        ...projectSourcePrice(row),
        actorId: actorByPrice.get(row.id),
        reason: row.publicationReason ?? undefined,
        ...(row.editionId && {
          priceList: {
            id: row.editionId,
            code: row.editionCode!,
            name: row.editionName!,
            revision: row.editionRevision!,
          },
        }),
      },
    })),
    total: rows[0]?.total ?? 0,
    page,
    pageSize,
  };
}

export async function purchasingSelectedPrices(
  tx: DbTx,
  scope: Scope,
  selection: PurchasingPriceSelection,
) {
  const { items, total } = await purchasingPriceCatalog(
    tx,
    scope,
    selection.kind === "ids" ? { asOf: selection.asOf } : selection.query,
    {
      page: 1,
      pageSize: purchasingPriceCsvRows + 1,
      ...(selection.kind === "ids" && { ids: selection.ids }),
    },
  );
  if (total > purchasingPriceCsvRows)
    throw new DomainError("PRICE_SELECTION_TOO_LARGE", 422);
  if (selection.kind === "ids" && items.length !== selection.ids.length)
    throw new DomainError("PRICE_SELECTION_UNAVAILABLE", 404);
  return items;
}
