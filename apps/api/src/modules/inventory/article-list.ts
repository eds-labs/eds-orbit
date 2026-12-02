import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  inventoryLookupKey,
  normalizeInventorySku,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import { codeMatchesArticle } from "./identifiers.ts";
import type { ArticlePage, ArticleQuery } from "./article-schemas.ts";

const sortFields = {
  sku: Prisma.sql`"sku"`,
  name: Prisma.sql`"name"`,
  onHand: Prisma.sql`"onHand"`,
  reserved: Prisma.sql`"reserved"`,
  available: Prisma.sql`"available"`,
  ean: Prisma.sql`"ean"`,
  unit: Prisma.sql`"unit"`,
} satisfies Record<ArticleQuery["sort"], Prisma.Sql>;

/** Apply search and location to both the rows and all category counts before paging. */
export async function listArticles(
  tx: DbTx,
  scope: Scope,
  query: ArticleQuery,
): Promise<ArticlePage> {
  const { projectId } = scope;
  const {
    q,
    location,
    category,
    descendants,
    sort,
    direction,
    page,
    pageSize,
  } = query;
  const order = Prisma.sql`${sortFields[sort]} ${direction === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`} NULLS LAST, "id" ASC`;
  const stockLocation =
    location === undefined
      ? Prisma.empty
      : Prisma.sql`AND stock."location" = ${location}`;
  const search =
    q === ""
      ? Prisma.empty
      : Prisma.sql`AND (
    strpos(inventory_normalize_sku(article."sku"), ${normalizeInventorySku(q)}) > 0
    OR strpos(lower(article."name"), lower(${q})) > 0
    OR strpos(article."ean", ${q}) > 0
    OR ${codeMatchesArticle(Prisma.sql`${inventoryLookupKey(q)}`)}
    OR EXISTS (
      SELECT 1 FROM "InventoryArticleIdentifier" AS alias
      WHERE alias."workspaceId" = article."workspaceId"
        AND alias."projectId" = article."projectId" AND alias."articleId" = article."id"
        AND strpos(inventory_normalize_sku(alias."value"), ${normalizeInventorySku(q)}) > 0
    )
  )`;
  const withLocation =
    location === undefined
      ? Prisma.empty
      : Prisma.sql`AND EXISTS (
    SELECT 1 FROM "FinanceStockItem" AS stock
    WHERE stock."projectId" = article."projectId" AND stock."articleId" = article."id" ${stockLocation}
  )`;
  const categoryFilter =
    category === "all"
      ? Prisma.sql`TRUE`
      : category === "uncategorized"
        ? Prisma.sql`NOT EXISTS (
      SELECT 1 FROM "InventoryArticleCategory" AS link
      WHERE link."projectId" = ${projectId}::uuid AND link."articleId" = article."id"
    )`
        : Prisma.sql`EXISTS (
      SELECT 1 FROM "InventoryArticleCategory" AS link
      JOIN category_tree AS tree ON tree."categoryId" = link."categoryId"
      WHERE link."projectId" = ${projectId}::uuid AND link."articleId" = article."id" AND tree."rootId" = ${category}::uuid
    )`;

  const [result] = await tx.$queryRaw<
    Array<Omit<ArticlePage, "page" | "pageSize">>
  >(Prisma.sql`
    WITH RECURSIVE categories AS (
      SELECT "id", "name", "parentId", "sortOrder" FROM "InventoryCategory" WHERE "projectId" = ${projectId}::uuid
    ), category_tree ("rootId", "categoryId") AS (
      SELECT "id", "id" FROM categories
      UNION
      SELECT tree."rootId", child."id"
      FROM category_tree AS tree JOIN categories AS child ON child."parentId" = tree."categoryId"
      WHERE ${descendants === "true"}
    ), matching_articles AS (
      SELECT article."id", article."sku", article."name", article."unit", article."ean", article."version"
      FROM "InventoryArticle" AS article
      WHERE article."projectId" = ${projectId}::uuid ${search} ${withLocation}
    ), category_totals AS (
      SELECT tree."rootId", count(DISTINCT article."id") AS "count"
      FROM category_tree AS tree
      JOIN "InventoryArticleCategory" AS link ON link."categoryId" = tree."categoryId" AND link."projectId" = ${projectId}::uuid
      JOIN matching_articles AS article ON article."id" = link."articleId"
      GROUP BY tree."rootId"
    ), filtered AS (
      SELECT article.* FROM matching_articles AS article WHERE ${categoryFilter}
    ), quantities AS (
      SELECT filtered.*, stock."onHand", stock."reserved", stock."onHand" - stock."reserved" AS "available"
      FROM filtered
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(stock."onHand"), 0) AS "onHand", coalesce(sum(stock."reserved"), 0) AS "reserved"
        FROM "FinanceStockItem" AS stock
        WHERE stock."projectId" = ${projectId}::uuid AND stock."articleId" = filtered."id" ${stockLocation}
      ) AS stock
    ), page_rows AS (
      SELECT * FROM quantities ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    )
    SELECT
      coalesce((SELECT jsonb_agg(to_jsonb(page_rows) ORDER BY ${order}) FROM page_rows), '[]'::jsonb) AS "items",
      (SELECT count(*)::int FROM filtered) AS "total",
      coalesce((SELECT jsonb_agg(location ORDER BY location) FROM (
        SELECT DISTINCT location FROM "FinanceStockItem" WHERE "projectId" = ${projectId}::uuid
      ) AS locations), '[]'::jsonb) AS "locations",
      coalesce((SELECT jsonb_agg(
        to_jsonb(categories) || jsonb_build_object('count', coalesce(category_totals.count, 0))
        ORDER BY categories."sortOrder", categories."name", categories."id"
      ) FROM categories LEFT JOIN category_totals ON category_totals."rootId" = categories."id"), '[]'::jsonb) AS "categories",
      (SELECT jsonb_build_object('all', count(*), 'uncategorized', count(*) FILTER (WHERE NOT EXISTS (
        SELECT 1 FROM "InventoryArticleCategory" AS link
        WHERE link."projectId" = ${projectId}::uuid AND link."articleId" = article."id"
      ))) FROM matching_articles AS article) AS "counts"
  `);
  return { ...result!, page, pageSize };
}
