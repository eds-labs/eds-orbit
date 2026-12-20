import { shipmentArticleLogistics } from "./article-logistics.ts";
import { eligibleStockSql } from "./stock-balances.ts";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { INVENTORY_ARTICLE_TAG_DOMAIN } from "../../../../../packages/module-contracts/src/erp-classification.ts";
import { attributeFilterSql } from "./attribute-filters.ts";
import { articleTagRows } from "./article-classification.ts";
import { articleIdentitySearch } from "./article-search.ts";
import {
  masterListSummaries,
  projectDay,
  qualityForArticles,
} from "./article-master.ts";
import {
  type ArticlePage,
  type ArticleQuery,
  articleContentColumns,
} from "./article-schemas.ts";
import {
  contentLanguages,
  contentSearchKeys,
  requireContentLanguage,
} from "./localized-content.ts";

import { readArticlePagePrices } from "./article-table-pricing.ts";
import { articleMediaSummaryJoin } from "./media-list.ts";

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
  itemGroupNumber: Prisma.sql`"itemGroupNumber"`,
  itemGroupName: Prisma.sql`lower("itemGroupName")`,
  tags: Prisma.sql`"tagSortKey"`,
  articleType: Prisma.sql`"articleType"`,
  lifecycle: Prisma.sql`"lifecycle"`,
  condition: Prisma.sql`"condition"`,
  salesEnabled: Prisma.sql`"salesEnabled"`,
  purchasingEnabled: Prisma.sql`"purchasingEnabled"`,
  stockMode: Prisma.sql`"stockMode"`,
  taxClassId: Prisma.sql`"taxSortCode"`,
  originCountry: Prisma.sql`"originCountry"`,
  customsCode: Prisma.sql`"customsCode"`,
  releaseDate: Prisma.sql`"releaseDate"`,
  discontinueDate: Prisma.sql`"discontinueDate"`,
  attributeQuality: Prisma.sql`"quality"`,
  hasShortDescription: Prisma.sql`"hasShortDescription"`,
  hasLongDescription: Prisma.sql`"hasLongDescription"`,
  missingTranslations: Prisma.sql`"missingTranslations"`,
  missingSeo: Prisma.sql`"missingSeo"`,
  mainImage: Prisma.sql`"hasMainImage"`,
  bundleStatus: Prisma.sql`"setStatus"`,
  bundleComponentCount: Prisma.sql`"setComponentCount"`,
  bundleAvailable: Prisma.sql`"setAvailable"`,
  bundleMissingComponents: Prisma.sql`"setMissingComponents"`,
  bundleCost: Prisma.sql`"setCost"`,
} satisfies Record<ArticleQuery["sort"], Prisma.Sql>;

type MediaSummary = ArticlePage["items"][number]["mediaSummary"];
type ContentSummary = ArticlePage["items"][number]["contentSummary"];

function localizedSummaryJoin(
  locale: string,
  translations: string[],
  projectDefault: string,
) {
  function effective(field: Prisma.Sql) {
    return Prisma.sql`COALESCE(chosen_content.${field}, group_content.${field},
      CASE WHEN text_group."groupId" IS NOT NULL THEN local_default.${field} END,
      group_default.${field})`;
  }
  const hasMissingTranslation = translations.length
    ? Prisma.sql`EXISTS (
        SELECT 1 FROM unnest(ARRAY[${Prisma.join(translations)}]::text[]) AS needed(locale)
        WHERE needed.locale IS DISTINCT FROM article."canonicalNameLanguage"
          AND NOT EXISTS (
            SELECT 1 FROM "InventoryArticleContent" AS copy
            WHERE (copy."workspaceId", copy."projectId", copy."articleId", copy.locale)
                = (article."workspaceId", article."projectId", article.id, needed.locale)
              AND copy.name IS NOT NULL
          )
          AND NOT EXISTS (
            SELECT 1 FROM "InventoryVariantGroupContent" shared
            WHERE (shared."workspaceId",shared."projectId",shared."groupId",shared.locale) =
              (text_group."workspaceId",text_group."projectId",text_group."groupId",needed.locale)
              AND shared.name IS NOT NULL
          )
      )`
    : Prisma.sql`false`;
  return Prisma.sql`
    LEFT JOIN "InventoryArticleContent" AS chosen_content
      ON (chosen_content."workspaceId", chosen_content."projectId", chosen_content."articleId", chosen_content.locale)
       = (article."workspaceId", article."projectId", article.id, ${locale})
    LEFT JOIN "InventoryVariant" AS text_group
      ON (text_group."workspaceId",text_group."projectId",text_group."articleId") = (article."workspaceId",article."projectId",article.id)
    LEFT JOIN "InventoryVariantGroupContent" AS group_content
      ON (group_content."workspaceId",group_content."projectId",group_content."groupId",group_content.locale) =
         (text_group."workspaceId",text_group."projectId",text_group."groupId",${locale})
    LEFT JOIN "InventoryArticleContent" AS local_default
      ON (local_default."workspaceId",local_default."projectId",local_default."articleId",local_default.locale) =
         (article."workspaceId",article."projectId",article.id,${projectDefault})
    LEFT JOIN "InventoryVariantGroupContent" AS group_default
      ON (group_default."workspaceId",group_default."projectId",group_default."groupId",group_default.locale) =
         (text_group."workspaceId",text_group."projectId",text_group."groupId",${projectDefault})
    CROSS JOIN LATERAL (
      SELECT COALESCE(btrim(${effective(Prisma.sql`"shortDescription"`)}), '') <> '' AS "hasShortDescription",
        COALESCE(jsonb_path_exists(${effective(Prisma.sql`"longDescription"`)}, '$.blocks.**.text ? (@ != "")'), false)
          AS "hasLongDescription",
        (${hasMissingTranslation}) AS "missingTranslations",
        (COALESCE(btrim(${effective(Prisma.sql`"seoTitle"`)}), '') = ''
          OR COALESCE(btrim(${effective(Prisma.sql`"seoDescription"`)}), '') = ''
          OR COALESCE(chosen_content.slug, '') = '') AS "missingSeo"
    ) AS copy_status
  `;
}

/** Apply non-category filters to rows and category facets before paging. */
export async function listArticles(
  tx: DbTx,
  scope: Scope,
  query: ArticleQuery,
): Promise<ArticlePage> {
  // Planner estimates for the effective views can trigger more LLVM compilation
  // than execution work on a page. Keep latency predictable in this transaction.
  await tx.$executeRaw`SET LOCAL jit = off`;
  const { workspaceId, projectId } = scope;
  const {
    q,
    location,
    warehouseId,
    locationId,
    manufacturerId,
    brandId,
    mpn,
    itemGroupId,
    tagIds,
    withoutItemGroup,
    withoutTags,
    attributeFilters,
    category,
    descendants,
    sort,
    direction,
    page,
    pageSize,
  } = query;
  const [config, today] = await Promise.all([
    contentLanguages(tx, scope),
    projectDay(tx, scope),
  ]);
  const contentLocale = query.contentLocale ?? config.defaultLanguage;
  requireContentLanguage(config, contentLocale);
  const translations = config.languages.filter(
    (language) => language !== config.defaultLanguage,
  );
  const summaryJoin = localizedSummaryJoin(
    contentLocale,
    translations,
    config.defaultLanguage,
  );
  const summarizeBeforePaging = articleContentColumns.some(
    (field) => query[field] !== undefined || sort === field,
  );
  const contentFilters = articleContentColumns.flatMap((field) =>
    query[field] === undefined
      ? []
      : [
          Prisma.sql`AND copy_status.${sortFields[field]} = ${query[field] === "true"}`,
        ],
  );
  const contentSummarySelect = summarizeBeforePaging
    ? Prisma.sql`, copy_status.*`
    : Prisma.empty;
  const mediaJoin = articleMediaSummaryJoin(
    contentLocale,
    config.defaultLanguage,
    query.mediaDocumentType,
  );
  const summarizeMediaEarly =
    sort === "mainImage" ||
    [
      query.hasImages,
      query.hasMainImage,
      query.mediaDocumentType,
      query.hasExpiredDocuments,
      query.missingAlt,
      query.hasUnreleasedDocuments,
    ].some((value) => value !== undefined);
  const mediaPredicates = [
    [query.hasImages, Prisma.sql`media_status."imageCount" > 0`],
    [query.hasMainImage, Prisma.sql`media_status."hasMainImage"`],
    [query.hasExpiredDocuments, Prisma.sql`media_status."hasExpiredDocuments"`],
    [query.missingAlt, Prisma.sql`media_status."missingAlt"`],
    [
      query.hasUnreleasedDocuments,
      Prisma.sql`media_status."hasUnreleasedDocuments"`,
    ],
    [
      query.mediaDocumentType
        ? query.mediaDocumentMissing === "true"
          ? "false"
          : "true"
        : undefined,
      Prisma.sql`media_status."matchesMediaDocumentType"`,
    ],
  ] as const;
  const mediaFilters = mediaPredicates.flatMap(([wanted, predicate]) =>
    wanted === undefined
      ? []
      : [Prisma.sql`AND (${predicate}) = ${wanted === "true"}`],
  );
  const searchKeys = contentSearchKeys(q);
  const localizedSearch = searchKeys.length
    ? Prisma.sql`OR article.id IN (
        SELECT copy."articleId" FROM "InventoryArticleContent" AS copy
        WHERE copy."workspaceId" = ${workspaceId}::uuid
          AND copy."projectId" = ${projectId}::uuid
          AND copy.locale IN (${Prisma.join(config.languages)})
          AND copy."searchTerms" @> ARRAY[${Prisma.join(searchKeys)}]::text[]
      )`
    : Prisma.empty;
  const groupSearch = searchKeys.length
    ? Prisma.sql`OR EXISTS (
    SELECT 1
    FROM "InventoryVariantGroupContent" copy
    LEFT JOIN "InventoryArticleContent" own
      ON (own."workspaceId",own."projectId",own."articleId",own.locale) =
         (article."workspaceId",article."projectId",article.id,copy.locale)
    WHERE (copy."workspaceId",copy."projectId",copy."groupId") =
      (article."workspaceId",article."projectId",effective_master."groupId")
      AND copy.locale IN (${Prisma.join(config.languages)})
      AND ((CASE WHEN own.name IS NULL AND copy.locale IS DISTINCT FROM article."canonicalNameLanguage"
                 THEN copy."nameTerms" ELSE '{}'::text[] END)
        || (CASE WHEN own.keywords IS NULL THEN copy."keywordTerms" ELSE '{}'::text[] END))
        @> ARRAY[${Prisma.join(searchKeys)}]::text[]
  )`
    : Prisma.empty;
  const attributePredicates = await attributeFilterSql(
    tx,
    scope,
    attributeFilters,
  );
  const order = Prisma.sql`${sortFields[sort]} ${direction === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`} NULLS LAST, "id" ASC`;
  const stockLocation = Prisma.sql`
    ${location === undefined ? Prisma.empty : Prisma.sql`AND stock."location" = ${location}`}
    ${locationId === undefined ? Prisma.empty : Prisma.sql`AND stock."stockLocationId" = ${locationId}::uuid`}
    ${
      warehouseId === undefined
        ? Prisma.empty
        : Prisma.sql`AND EXISTS (
      SELECT 1 FROM "InventoryStockLocation" bin
      WHERE bin."workspaceId" = stock."workspaceId" AND bin."projectId" = stock."projectId"
        AND bin."id" = stock."stockLocationId" AND bin."warehouseId" = ${warehouseId}::uuid
    )`
    }
  `;
  const search =
    q === ""
      ? Prisma.empty
      : Prisma.sql`AND (
    ${articleIdentitySearch(q)}
    OR strpos(lower(maker."displayName"), lower(${q})) > 0
    OR strpos(lower(company.name), lower(${q})) > 0
    OR strpos(lower(brand."name"), lower(${q})) > 0
    ${localizedSearch}
    ${groupSearch}
  )`;
  const structuredLocation =
    warehouseId !== undefined || locationId !== undefined;
  const withLocation =
    location === undefined && !structuredLocation
      ? Prisma.empty
      : Prisma.sql`AND (${structuredLocation ? Prisma.empty : Prisma.sql`article."articleType" = 'bundle' OR`} EXISTS (
    SELECT 1 FROM "FinanceStockItem" AS stock
    WHERE stock."projectId" = article."projectId" AND stock."articleId" = article."id" ${stockLocation}
  ))`;
  const makers = [
    manufacturerId
      ? Prisma.sql`AND effective_master."manufacturerId" = ${manufacturerId}::uuid`
      : Prisma.empty,
    brandId
      ? Prisma.sql`AND effective_master."brandId" = ${brandId}::uuid`
      : Prisma.empty,
    mpn
      ? Prisma.sql`AND lower(article."manufacturerPartNumber") = lower(${mpn})`
      : Prisma.empty,
  ];
  const groupFilter = itemGroupId
    ? Prisma.sql`AND effective_master."itemGroupId" = ${itemGroupId}::uuid`
    : withoutItemGroup === "true"
      ? Prisma.sql`AND effective_master."itemGroupId" IS NULL`
      : Prisma.empty;
  const tagLinks = Prisma.sql`
    FROM "InventoryEffectiveArticleTag" AS link
    WHERE link."workspaceId" = ${workspaceId}::uuid
      AND link."projectId" = ${projectId}::uuid
      AND link.domain = ${INVENTORY_ARTICLE_TAG_DOMAIN}
      AND link."articleId" = article.id
  `;
  const tagFilter = tagIds
    ? Prisma.sql`
      AND (SELECT count(*) ${tagLinks}
        AND link."tagId" IN (${Prisma.join(tagIds.map((id) => Prisma.sql`${id}::uuid`))})
      ) = ${tagIds.length}
    `
    : withoutTags === "true"
      ? Prisma.sql`AND NOT EXISTS (SELECT 1 ${tagLinks})`
      : Prisma.empty;
  const tagSort =
    sort === "tags"
      ? Prisma.sql`(
        SELECT min(lower(tag.name))
        ${articleTagRows(scope, Prisma.sql`filtered.id`, true)}
      )`
      : Prisma.sql`NULL::text`;
  const selectedCategory =
    category === "all" || category === "uncategorized" ? null : category;
  const categoryFilter =
    category === "all"
      ? Prisma.sql`TRUE`
      : category === "uncategorized"
        ? Prisma.sql`NOT EXISTS (
      SELECT 1 FROM "InventoryEffectiveArticleCategory" AS link
      WHERE link."projectId" = ${projectId}::uuid AND link."articleId" = article."id"
    )`
        : Prisma.sql`EXISTS (
      SELECT 1 FROM "InventoryEffectiveArticleCategory" AS link
      JOIN category_tree AS tree ON tree."categoryId" = link."categoryId"
      WHERE link."projectId" = ${projectId}::uuid AND link."articleId" = article."id"
    )`;

  const masterPredicates = [
    query.articleType
      ? Prisma.sql`AND article."articleType" = ${query.articleType}`
      : Prisma.empty,
    query.lifecycle
      ? Prisma.sql`AND article.lifecycle = ${query.lifecycle}`
      : Prisma.empty,
    query.condition
      ? Prisma.sql`AND article.condition = ${query.condition}`
      : Prisma.empty,
    query.salesEnabled
      ? Prisma.sql`AND article."salesEnabled" = ${query.salesEnabled === "true"}`
      : Prisma.empty,
    query.purchasingEnabled
      ? Prisma.sql`AND article."purchasingEnabled" = ${query.purchasingEnabled === "true"}`
      : Prisma.empty,
    query.stockMode
      ? Prisma.sql`AND article."stockMode" = ${query.stockMode}`
      : Prisma.empty,
    query.taxClassId
      ? Prisma.sql`AND article."taxClassId" = ${query.taxClassId}::uuid`
      : Prisma.empty,
    query.originCountry
      ? Prisma.sql`AND effective_master."originCountry" = ${query.originCountry}`
      : Prisma.empty,
    query.customsCode
      ? Prisma.sql`AND effective_master."customsCode" = ${query.customsCode}`
      : Prisma.empty,
    query.releaseDate
      ? Prisma.sql`AND article."releaseDate" = ${query.releaseDate}::date`
      : Prisma.empty,
    query.discontinueDate
      ? Prisma.sql`AND article."discontinueDate" = ${query.discontinueDate}::date`
      : Prisma.empty,
  ];
  const bundleLocation = location ?? null;
  const bundleCriteria = Prisma.sql`
    ${
      query.bundleComponent
        ? Prisma.sql`AND article."articleType" IN ('stock','packaging')
      AND article."stockMode" = 'tracked' AND article.lifecycle IN ('active','discontinued')`
        : Prisma.empty
    }
    ${query.bundleStatus ? Prisma.sql`AND sets.status = ${query.bundleStatus}` : Prisma.empty}
    ${query.bundleMissingComponents === "true" ? Prisma.sql`AND sets.missing > 0` : Prisma.empty}
    ${query.bundleMissingComponents === "false" ? Prisma.sql`AND sets.missing = 0` : Prisma.empty}
  `;
  const matchingFrom = Prisma.sql`
      FROM "InventoryArticle" AS article
      JOIN "InventoryEffectiveArticleMaster" AS effective_master
        ON (effective_master."workspaceId",effective_master."projectId",effective_master."articleId") =
           (article."workspaceId",article."projectId",article.id)
      LEFT JOIN "InventoryManufacturer" AS maker
        ON (maker."workspaceId", maker."projectId", maker."id") =
           (article."workspaceId", article."projectId", effective_master."manufacturerId")
      LEFT JOIN "FinanceCounterparty" AS company
        ON (company."workspaceId", company."projectId", company."id") =
           (maker."workspaceId", maker."projectId", maker."partnerId")
      LEFT JOIN "InventoryBrand" AS brand
        ON (brand."workspaceId", brand."projectId", brand."id") =
           (article."workspaceId", article."projectId", effective_master."brandId")

      LEFT JOIN "ErpTaxClass" AS tax
        ON (tax."workspaceId",tax."projectId",tax.id) =
           (article."workspaceId",article."projectId",article."taxClassId")
      LEFT JOIN LATERAL (
        SELECT CASE
          WHEN released.id IS NOT NULL AND COALESCE(released."validUntil" >= ${today}::date, true) THEN 'active'
          WHEN draft.id IS NOT NULL THEN 'draft'
          WHEN released.id IS NOT NULL THEN 'expired'
          ELSE 'missing' END AS status,
          (SELECT count(*)::int FROM "InventorySetComponent" c
            WHERE (c."workspaceId",c."projectId",c."versionId") = (article."workspaceId",article."projectId",COALESCE(released.id,draft.id))) AS components,
          balance.available, balance.missing
        FROM (SELECT article.id WHERE article."articleType" = 'bundle') candidate
        LEFT JOIN LATERAL (
          SELECT v.id,v."validUntil" FROM "InventorySetVersion" v
          WHERE (v."workspaceId",v."projectId",v."articleId") = (article."workspaceId",article."projectId",candidate.id)
            AND v."validFrom" <= ${today}::date
          ORDER BY v.version DESC LIMIT 1
        ) released ON true
        LEFT JOIN LATERAL (
          SELECT v.id FROM "InventorySetVersion" v
          WHERE (v."workspaceId",v."projectId",v."articleId") = (article."workspaceId",article."projectId",candidate.id)
            AND v."activatedAt" IS NULL
        ) draft ON true
        LEFT JOIN LATERAL (
          SELECT min(stock."possibleSets") AS available, count(*) FILTER (WHERE stock."itemId" IS NULL OR stock."possibleSets" = 0)::int AS missing
          FROM inventory_set_stock(article."workspaceId",article."projectId",released.id,${bundleLocation}::text) stock
          HAVING count(*) > 0
        ) balance ON ${bundleLocation}::text IS NOT NULL AND COALESCE(released."validUntil" >= ${today}::date, true)
      ) sets ON true
      ${summarizeBeforePaging ? summaryJoin : Prisma.empty}
      ${summarizeMediaEarly ? mediaJoin : Prisma.empty}
  `;
  const matchingWhere = Prisma.sql`
      WHERE article."workspaceId" = ${workspaceId}::uuid AND article."projectId" = ${projectId}::uuid
        ${search} ${withLocation} ${bundleCriteria} ${Prisma.join(makers, " ")} ${groupFilter} ${tagFilter} ${attributePredicates}
        ${Prisma.join(masterPredicates, " ")} ${contentFilters.length ? Prisma.join(contentFilters, " ") : Prisma.empty}
        ${mediaFilters.length ? Prisma.join(mediaFilters, " ") : Prisma.empty}
  `;
  const calculateBeforePaging =
    query.quality !== undefined || sort === "attributeQuality";
  const candidates = calculateBeforePaging
    ? await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT article.id ${matchingFrom} ${matchingWhere}`,
      )
    : [];
  const qualities = await qualityForArticles(
    tx,
    scope,
    candidates.map(({ id }) => id),
  );
  const qualityJoin = calculateBeforePaging
    ? Prisma.sql`LEFT JOIN jsonb_to_recordset(
        ${JSON.stringify([...qualities].map(([id, quality]) => ({ id, quality })))}::jsonb
      ) AS article_quality(id uuid, quality text) ON article_quality.id = article.id`
    : Prisma.empty;
  const qualityColumn = calculateBeforePaging
    ? Prisma.sql`article_quality.quality`
    : Prisma.sql`NULL::text`;
  const matchingSource = Prisma.sql`${matchingFrom} ${qualityJoin} ${matchingWhere}`;
  const qualityWhere = query.quality
    ? Prisma.sql`AND article_quality.quality = ${query.quality}`
    : Prisma.empty;

  type Result = Omit<ArticlePage, "page" | "pageSize" | "items"> & {
    items: Omit<
      ArticlePage["items"][number],
      "master" | "attributeQuality" | "contentSummary" | "mediaSummary"
    >[];
  };
  const [result] = await tx.$queryRaw<Result[]>(Prisma.sql`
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
             effective_master."itemGroupId",
             article."manufacturerPartNumber", COALESCE(maker."displayName",company.name) AS "manufacturerName",
             brand.name AS "brandName",
             article."articleType", article."lifecycle", article."condition", article."salesEnabled",
             article."purchasingEnabled", article."stockMode", tax.code AS "taxSortCode",
             effective_master."originCountry", effective_master."customsCode", article."releaseDate", article."discontinueDate",
             sets.status AS "setStatus", sets.components AS "setComponentCount", sets.available AS "setAvailable", sets.missing AS "setMissingComponents",
             NULL::numeric AS "setCost",
             CASE WHEN sets.status IS NOT NULL THEN jsonb_build_object('status',sets.status,'componentCount',sets.components,
               'available',sets.available,'missingComponents',sets.missing,'cost',NULL) END AS "bundleSummary",
             ${qualityColumn} AS "quality"${contentSummarySelect}
             ${summarizeMediaEarly ? Prisma.sql`, media_status."hasMainImage"` : Prisma.empty}
      ${matchingSource} ${qualityWhere}
    ), category_members ("categoryId", "articleId") AS (
      SELECT link."categoryId", article."id"
      FROM "InventoryEffectiveArticleCategory" AS link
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
      SELECT filtered.*, stock.*,
        stock."onHand" + stock."inspectionOnHand" AS "physicalOnHand",
        stock."available" AS "publishable",
        primary_category."name" AS "primaryCategoryName",
        item_group."groupNumber" AS "itemGroupNumber", item_group.name AS "itemGroupName",
        CASE WHEN item_group.id IS NOT NULL THEN jsonb_build_object(
          'id', item_group.id, 'groupNumber', item_group."groupNumber", 'name', item_group.name, 'active', item_group.active
        ) END AS "itemGroup",
        ${tagSort} AS "tagSortKey"
      FROM filtered
      LEFT JOIN "InventoryItemGroup" AS item_group
        ON (item_group."workspaceId", item_group."projectId", item_group.id) =
           (${workspaceId}::uuid, ${projectId}::uuid, filtered."itemGroupId")
      LEFT JOIN "InventoryEffectiveArticleCategory" AS primary_link
        ON primary_link."workspaceId" = ${workspaceId}::uuid AND primary_link."projectId" = ${projectId}::uuid
        AND primary_link."articleId" = filtered."id" AND primary_link."isPrimary"
      LEFT JOIN categories AS primary_category ON primary_category."id" = primary_link."categoryId"
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(stock."onHand"), 0) AS "onHand",
          coalesce(sum(stock.reserved), 0) AS "reserved",
          coalesce(sum(stock.blocked), 0) AS "blocked",
          coalesce(sum(stock."inspectionOnHand"), 0) AS "inspectionOnHand",
          coalesce(sum(${eligibleStockSql("stock")}), 0) AS "available"
        FROM "FinanceStockItem" AS stock
        WHERE stock."projectId" = ${projectId}::uuid AND stock."articleId" = filtered."id" ${stockLocation}
      ) AS stock
    ), page_rows AS (
      SELECT * FROM quantities ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    )
    SELECT
      coalesce((SELECT jsonb_agg(
        (to_jsonb(page_rows) - ARRAY[
          'itemGroupNumber','itemGroupName','tagSortKey','articleType','lifecycle','condition',
          'salesEnabled','purchasingEnabled','stockMode','taxSortCode','originCountry','customsCode',
          'releaseDate','discontinueDate','quality','setStatus','setComponentCount','setAvailable','setMissingComponents','setCost','hasShortDescription','hasLongDescription','missingTranslations','missingSeo','hasMainImage'
        ])
        || jsonb_build_object('tags', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'id', tag.id, 'name', tag.name, 'color', tag.color, 'active', tag.active
          ) ORDER BY lower(tag.name), tag.id)
          ${articleTagRows(scope, Prisma.sql`page_rows.id`, true)}
        ), '[]'::jsonb)) ORDER BY ${order}
      ) FROM page_rows), '[]'::jsonb) AS "items",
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
        SELECT 1 FROM "InventoryEffectiveArticleCategory" AS link
        WHERE link."projectId" = ${projectId}::uuid AND link."articleId" = article."id"
      ))) FROM matching_articles AS article) AS "counts"
  `);
  const { items, ...summary } = result!;
  const ids = items.map(({ id }) => id);
  const [master, pageQualities, contentSummaries, mediaSummaries, prices, logistics] =
    await Promise.all([
      ids.length ? masterListSummaries(tx, scope, ids) : new Map(),
      query.includeQuality === "true" && !calculateBeforePaging
        ? qualityForArticles(tx, scope, ids)
        : qualities,
      ids.length
        ? tx.$queryRaw<(ContentSummary & { id: string })[]>`
          SELECT article.id, copy_status.*
          FROM "InventoryArticle" AS article ${summaryJoin}
          WHERE article."workspaceId" = ${workspaceId}::uuid
            AND article."projectId" = ${projectId}::uuid
            AND article.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
        `
        : [],
      ids.length
        ? tx.$queryRaw<(MediaSummary & { id: string })[]>`
          SELECT article.id, "imageCount", "documentCount", "mainImage",
            "hasExpiredDocuments", "missingAlt", "hasUnreleasedDocuments"
          FROM "InventoryArticle" AS article ${mediaJoin}
          WHERE article."workspaceId" = ${workspaceId}::uuid
            AND article."projectId" = ${projectId}::uuid
            AND article.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
        `
        : [],
      readArticlePagePrices(tx, scope, items, query, today),
      shipmentArticleLogistics(tx, scope, ids),
    ]);
  const mediaByArticle = new Map(
    mediaSummaries.map(({ id, ...media }) => [id, media]),
  );
  const byArticle = new Map(
    contentSummaries.map(({ id, ...content }) => [id, content]),
  );
  return {
    ...summary,
    ...(prices && { pricing: prices.pricing }),
    page,
    pageSize,
    items: items.map((item) => ({
      ...item,
      ...(prices && { prices: prices.rows.get(item.id)! }),
      master: master.get(item.id)!,
      logistics: logistics.get(item.id)!,
      contentSummary: byArticle.get(item.id)!,
      mediaSummary: mediaByArticle.get(item.id)!,
      attributeQuality: pageQualities.get(item.id) ?? null,
    })),
  };
}
