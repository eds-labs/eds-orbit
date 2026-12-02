-- Read-only classification release inventory. Run with full project visibility:
-- psql -X -v ON_ERROR_STOP=1 -f scripts/inventory-classification-preflight.sql
-- The result contains counts and schema metadata, no company or product data.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL row_security = off;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';

WITH articles AS MATERIALIZED (
  SELECT a.id, a."workspaceId", a."projectId", to_jsonb(a) AS record
  FROM public."InventoryArticle" a
), category_links AS (
  SELECT link."articleId", link."categoryId",
    a.id IS NULL OR c.id IS NULL
      OR a."projectId" <> link."projectId" OR c."projectId" <> link."projectId"
      OR a."workspaceId" <> link."workspaceId" OR c."workspaceId" <> link."workspaceId"
      AS outside_scope
  FROM public."InventoryArticleCategory" link
  LEFT JOIN articles a ON a.id = link."articleId"
  LEFT JOIN public."InventoryCategory" c ON c.id = link."categoryId"
)
SELECT jsonb_pretty(jsonb_build_object(
  'latestSuccessfulMigration', (
    SELECT migration_name FROM public."_prisma_migrations"
    WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
    ORDER BY finished_at DESC LIMIT 1
  ),
  'unresolvedMigrations', (
    SELECT count(*) FROM public."_prisma_migrations"
    WHERE finished_at IS NULL AND rolled_back_at IS NULL
  ),
  'schema', jsonb_build_object(
    'itemGroups', to_regclass('public."InventoryItemGroup"') IS NOT NULL,
    'erpTags', to_regclass('public."ErpTag"') IS NOT NULL,
    'articleTagLinks', to_regclass('public."InventoryArticleTag"') IS NOT NULL,
    'classificationColumns', COALESCE((
      SELECT jsonb_agg(column_name ORDER BY column_name)
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'InventoryArticle'
        AND lower(column_name) ~ '(group|tag|label|attribute|classification)'
    ), '[]'::jsonb)
  ),
  'inventory', jsonb_build_object(
    'articles', (SELECT count(*) FROM articles),
    'articleProjects', (SELECT count(DISTINCT "projectId") FROM articles),
    'articleGroups', (SELECT count(*) FROM articles WHERE nullif(record->>'itemGroupId','') IS NOT NULL),
    'legacyGroupValues', (SELECT count(*) FROM articles WHERE
      coalesce(nullif(record->>'merchandiseGroup',''), nullif(record->>'itemGroup',''), nullif(record->>'productGroup','')) IS NOT NULL),
    'legacyTagValues', (SELECT count(*) FROM articles WHERE
      coalesce(nullif(record->>'tags','[]'), nullif(record->>'labels','[]')) IS NOT NULL),
    'categoryLinks', (SELECT count(*) FROM category_links),
    'invalidCategoryLinks', (SELECT count(*) FROM category_links WHERE outside_scope),
    'primaryCategories', (SELECT count(*) FROM public."InventoryArticleCategory" WHERE "isPrimary"),
    'manufacturerLinks', (SELECT count(*) FROM articles WHERE nullif(record->>'manufacturerId','') IS NOT NULL),
    'brandLinks', (SELECT count(*) FROM articles WHERE nullif(record->>'brandId','') IS NOT NULL),
    'stockPositions', (SELECT count(*) FROM public."FinanceStockItem"),
    'stockMovements', (SELECT count(*) FROM public."FinanceStockMovement")
  ),
  'otherModules', jsonb_build_object(
    'supportSettingsWithTags', (
      SELECT count(*) FROM public."ProjectModule" WHERE "moduleId" = 'support'
        AND jsonb_typeof(settings->'tags') = 'array' AND settings->'tags' <> '[]'::jsonb
    ),
    'cmsTags', (SELECT count(*) FROM public."CmsTaxonomyTerm" WHERE kind = 'tag')
  )
));
ROLLBACK;
