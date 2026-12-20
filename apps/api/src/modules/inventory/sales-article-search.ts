import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  SalesArticleSearchView,
  salesArticleReferenceQuery,
  salesArticleSearchQuery,
} from "../../../../../packages/schemas/src/sales-draft-search.ts";
import type { z } from "zod";
import { projectDay } from "./article-master.ts";
import {
  articleOperations,
  canTrackStock,
  commercialArticleLifecycles,
  inventoryArticleTypes,
} from "./article-policy.ts";
import { articleIdentitySearch, exactArticleCode } from "./article-search.ts";
import { availableSetLocations } from "./bundles.ts";
import { requireInventoryAccess } from "./service.ts";
import {
  eligibleStockSql,
  readStockLocations,
  readTrackingAvailability,
  withStockAvailability,
} from "./stock-balances.ts";
import { salesUnitOptions, salesUnitsByArticle } from "./units.ts";

const scopeFields = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

export async function searchSaleArticles(
  tx: DbTx,
  scope: Scope,
  { q, page, pageSize }: z.output<typeof salesArticleSearchQuery>,
) {
  await requireInventoryAccess(tx, scope);
  const today = await projectDay(tx, scope);
  const { workspaceId, projectId } = scope;
  const inventoryScope = Prisma.sql`"workspaceId" = ${workspaceId}::uuid AND "projectId" = ${projectId}::uuid`;
  const rank = q
    ? Prisma.sql`CASE
    WHEN ${exactArticleCode(q)} OR lower(article."manufacturerPartNumber") = lower(${q}) THEN 0
    WHEN lower(article.name) = lower(${q}) THEN 1 ELSE 2 END`
    : Prisma.sql`0::int`;
  const rows = await tx.$queryRaw<
    {
      id: string;
      sku: string;
      name: string;
      unit: string;
      baseUnitCode: string | null;
      kind: SalesArticleSearchView["items"][number]["kind"];
      isVariant: boolean;
      available: number | null;
    }[]
  >`
    WITH matches AS (
      SELECT article.id, article.sku, article.name, article.unit, article."baseUnitCode", ${rank} AS rank,
        CASE WHEN article."articleType" = 'bundle' THEN 'set'
             WHEN article."articleType" = 'service' THEN 'service'
             WHEN article."stockMode" = 'tracked' THEN 'stock' ELSE 'nonstock' END AS kind
      FROM "InventoryArticle" article
      WHERE article."workspaceId" = ${workspaceId}::uuid AND article."projectId" = ${projectId}::uuid
        AND article."salesEnabled"
        AND article.lifecycle IN (${Prisma.join(commercialArticleLifecycles)})
        AND article."articleType" IN (${Prisma.join(inventoryArticleTypes)})
        AND (article."articleType" <> 'bundle' OR COALESCE((
          SELECT v."validUntil" IS NULL OR v."validUntil" >= ${today}::date
          FROM "InventorySetVersion" v
          WHERE (v."workspaceId", v."projectId", v."articleId") = (article."workspaceId", article."projectId", article.id)
            AND v."validFrom" <= ${today}::date
          ORDER BY v.version DESC LIMIT 1
        ), false))
        ${q ? Prisma.sql`AND ${articleIdentitySearch(q)}` : Prisma.empty}
      ORDER BY rank, article.sku, article.id
      OFFSET ${(page - 1) * pageSize} LIMIT ${pageSize + 1}
    )
    SELECT matches.id, matches.sku, matches.name, matches.unit, matches."baseUnitCode", matches.kind,
      EXISTS (SELECT FROM "InventoryVariant" WHERE ${inventoryScope} AND "articleId" = matches.id) AS "isVariant",
      balance.available
    FROM matches
    LEFT JOIN LATERAL (
      SELECT CASE WHEN count(*) = 1 THEN max(${eligibleStockSql("stock")})::int END AS available
      FROM "FinanceStockItem" stock
      WHERE stock."workspaceId" = ${workspaceId}::uuid AND stock."projectId" = ${projectId}::uuid AND stock."articleId" = matches.id
    ) balance ON matches.kind = 'stock'
    ORDER BY matches.rank, matches.sku, matches.id`;
  const matches = rows.slice(0, pageSize);
  const units = await salesUnitsByArticle(
    tx,
    scope,
    matches.map(({ id }) => id),
  );
  return {
    page,
    hasMore: rows.length > pageSize,
    items: matches.map(
      ({ id, sku, name, unit, kind, isVariant, available, baseUnitCode }) => ({
        id,
        sku,
        name,
        unit,
        kind,
        isVariant,
        available,
        ...salesUnitOptions(
          { unit, baseUnitCode },
          kind === "set" ? [] : (units.get(id) ?? []),
        ),
      }),
    ),
  };
}

/** Resolve only the chosen master or its explicit legacy position. */
export async function saleArticleReferences(
  tx: DbTx,
  scope: Scope,
  {
    itemId,
    articleId,
    page,
    pageSize,
  }: z.output<typeof salesArticleReferenceQuery>,
) {
  await requireInventoryAccess(tx, scope);
  const where = scopeFields(scope);
  const positions = {
    id: true,
    sku: true,
    articleId: true,
    location: true,
    variant: true,
    unit: true,
    stockLocationId: true,
    onHand: true,
    reserved: true,
    blocked: true,
  } as const;
  const exactPosition = itemId
    ? await tx.financeStockItem.findFirst({
        where: { ...where, id: itemId },
        select: positions,
      })
    : null;
  const chosenArticle = articleId ?? exactPosition?.articleId;
  const article = chosenArticle
    ? await tx.inventoryArticle.findFirst({
        where: { ...where, id: chosenArticle },
        select: {
          id: true,
          sku: true,
          name: true,
          unit: true,
          baseUnitCode: true,
          articleType: true,
          lifecycle: true,
          stockMode: true,
          salesEnabled: true,
          purchasingEnabled: true,
        },
      })
    : null;
  const empty = {
    page,
    hasMore: false,
    items: [],
    stockArticles: [],
    nonstockArticles: [],
    setArticles: [],
  };
  if (!article || articleOperations(article).sale) return empty;

  const { id, sku, name, unit, articleType } = article;
  const offset = (page - 1) * pageSize;
  if (articleType === "bundle") {
    const locations = (
      await availableSetLocations(tx, scope, [id], {
        offset,
        limit: pageSize + 1,
      })
    ).get(id);
    if (!locations) return empty;
    return {
      ...empty,
      hasMore: locations.length > pageSize,
      setArticles: [
        {
          id,
          sku,
          name,
          unit,
          locations: locations.slice(0, pageSize),
          ...salesUnitOptions(article, []),
        },
      ],
    };
  }
  const units = (await salesUnitsByArticle(tx, scope, [id])).get(id) ?? [];
  const master = { id, sku, name, unit, ...salesUnitOptions(article, units) };
  if (!canTrackStock(article)) return { ...empty, nonstockArticles: [master] };

  const stock = exactPosition
    ? [exactPosition]
    : await tx.financeStockItem.findMany({
        where: { ...where, articleId: id },
        select: positions,
        orderBy: [{ location: "asc" }, { id: "asc" }],
        skip: offset,
        take: pageSize + 1,
      });
  const pagePositions = stock.slice(0, pageSize);
  const [locations, traced] = await Promise.all([
    readStockLocations(tx, scope, pagePositions),
    readTrackingAvailability(tx, scope, pagePositions),
  ]);
  return {
    ...empty,
    stockArticles: [master],
    hasMore: stock.length > pageSize,
    items: pagePositions.map((row) => ({
      id: row.id,
      sku: row.sku,
      articleId: row.articleId,
      location: row.location,
      variant: row.variant,
      unit: row.unit,
      available: withStockAvailability(row, locations, traced.get(row.id)).available,
      ...salesUnitOptions(article, units, row.unit),
    })),
  };
}
