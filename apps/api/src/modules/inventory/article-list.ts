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
  primaryCategoryName: Prisma.sql`"primaryCategoryName"`,
  manufacturerName: Prisma.sql`"manufacturerName"`,
  brandName: Prisma.sql`"brandName"`,
  manufacturerPartNumber: Prisma.sql`"manufacturerPartNumber"`,
} satisfies Record<ArticleQuery["sort"], Prisma.Sql>;

/** Apply search and location to both the rows and all category counts before paging. */
export async function listArticles(
  tx: DbTx,
  scope: Scope,
  query: ArticleQuery,
): Promise<ArticlePage> {
  const { workspaceId, projectId } = scope;
  const {
    q,
    location,
    manufacturerId,
    brandId,
    mpn,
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
    OR strpos(lower(maker."displayName"), lower(${q})) > 0
    OR strpos(lower(company.name), lower(${q})) > 0
    OR strpos(lower(brand."name"), lower(${q})) > 0
    OR strpos(lower(article."manufacturerPartNumber"), lower(${q})) > 0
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
  const makers = [
    manufacturerId
      ? Prisma.sql`AND article."manufacturerId" = ${manufacturerId}::uuid`
      : Prisma.empty,
    brandId
      ? Prisma.sql`AND article."brandId" = ${brandId}::uuid`
      : Prisma.empty,
    mpn
      ? Prisma.sql`AND lower(article."manufacturerPartNumber") = lower(${mpn})`
      : Prisma.empty,
  ];
  const selectedCategory =
    category === "all" || category === "uncategorized" ? null : category;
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
      WHERE link."projectId" = ${projectId}::uuid AND link."articleId" = article."id"
    )`;

  const [result] = await tx.$queryRaw<
    Array<Omit<ArticlePage, "page" | "pageSize">>
  >(Prisma.sql`
    WITH RECURSIVE categories AS (
      SELECT "id", "name", "parentId", "sortOrder", "categoryNumber", "active", "version"
      FROM "InventoryCategory"
      WHERE "workspaceId" = ${workspaceId}::uuid AND "projectId" = ${projectId}::uuid
    ), inactive_categories ("id") AS (
      SELECT "id" FROM categories WHERE NOT "active"
      UNION
      SELECT child."id"
      FROM inactive_categories AS parent JOIN categories AS child ON child."parentId" = parent."id"
    ), category_tree ("categoryId") AS (
      SELECT "id" FROM categories WHERE "id" = ${selectedCategory}::uuid
      UNION
      SELECT child."id"
      FROM category_tree AS tree JOIN categories AS child ON child."parentId" = tree."categoryId"
      WHERE ${descendants === "true"}
    ), matching_articles AS (
      SELECT article."id", article."sku", article."name", article."unit", article."ean", article."version",
             article."manufacturerPartNumber", COALESCE(maker."displayName",company.name) AS "manufacturerName",
             brand.name AS "brandName"
      FROM "InventoryArticle" AS article
      LEFT JOIN "InventoryManufacturer" AS maker
        ON (maker."workspaceId", maker."projectId", maker."id") =
           (article."workspaceId", article."projectId", article."manufacturerId")
      LEFT JOIN "FinanceCounterparty" AS company
        ON (company."workspaceId", company."projectId", company."id") =
           (maker."workspaceId", maker."projectId", maker."partnerId")
      LEFT JOIN "InventoryBrand" AS brand
        ON (brand."workspaceId", brand."projectId", brand."id") =
           (article."workspaceId", article."projectId", article."brandId")
      WHERE article."workspaceId" = ${workspaceId}::uuid AND article."projectId" = ${projectId}::uuid
        ${search} ${withLocation} ${Prisma.join(makers, " ")}
    ), category_members ("categoryId", "articleId") AS (
      SELECT link."categoryId", article."id"
      FROM "InventoryArticleCategory" AS link
      JOIN matching_articles AS article ON article."id" = link."articleId"
      WHERE link."workspaceId" = ${workspaceId}::uuid AND link."projectId" = ${projectId}::uuid
      UNION
      SELECT category."parentId", members."articleId"
      FROM category_members AS members JOIN categories AS category ON category."id" = members."categoryId"
      WHERE ${descendants === "true"} AND category."parentId" IS NOT NULL
    ), category_totals AS (
      SELECT "categoryId", count(*) AS "count"
      FROM category_members
      GROUP BY "categoryId"
    ), filtered AS (
      SELECT article.* FROM matching_articles AS article WHERE ${categoryFilter}
    ), quantities AS (
      SELECT filtered.*, stock."onHand", stock."reserved", stock."onHand" - stock."reserved" AS "available",
        primary_category."name" AS "primaryCategoryName"
      FROM filtered
      LEFT JOIN "InventoryArticleCategory" AS primary_link
        ON primary_link."workspaceId" = ${workspaceId}::uuid AND primary_link."projectId" = ${projectId}::uuid
        AND primary_link."articleId" = filtered."id" AND primary_link."isPrimary"
      LEFT JOIN categories AS primary_category ON primary_category."id" = primary_link."categoryId"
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
      (${Boolean(mpn || q)} AND (SELECT count(*) > 1 FROM filtered
        WHERE lower("manufacturerPartNumber") = lower(${mpn ?? q}))) AS "mpnAmbiguous",
      coalesce((SELECT jsonb_agg(location ORDER BY location) FROM (
        SELECT DISTINCT location FROM "FinanceStockItem" WHERE "projectId" = ${projectId}::uuid
      ) AS locations), '[]'::jsonb) AS "locations",
      coalesce((SELECT jsonb_agg(
        to_jsonb(categories) || jsonb_build_object(
          'count', coalesce(category_totals.count, 0), 'effectiveActive', inactive_categories."id" IS NULL
        )
        ORDER BY categories."sortOrder", categories."name", categories."id"
      ) FROM categories
      LEFT JOIN category_totals ON category_totals."categoryId" = categories."id"
      LEFT JOIN inactive_categories ON inactive_categories."id" = categories."id"), '[]'::jsonb) AS "categories",
      (SELECT jsonb_build_object('all', count(*), 'uncategorized', count(*) FILTER (WHERE NOT EXISTS (
        SELECT 1 FROM "InventoryArticleCategory" AS link
        WHERE link."projectId" = ${projectId}::uuid AND link."articleId" = article."id"
      ))) FROM matching_articles AS article) AS "counts"
  `);
  return { ...result!, page, pageSize };
}
