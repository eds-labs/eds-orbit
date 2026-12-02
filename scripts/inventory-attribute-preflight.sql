-- Counts and schema metadata only. Use psql -X -v ON_ERROR_STOP=1 with full
-- visibility to the intended deployment target. This transaction cannot write.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL row_security = off;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';

SELECT jsonb_pretty(jsonb_build_object(
  'recentSuccessfulMigrations', (
    SELECT jsonb_agg(jsonb_build_object('name', migration_name, 'checksum', checksum) ORDER BY finished_at DESC)
    FROM (SELECT migration_name,checksum,finished_at FROM public."_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
      ORDER BY finished_at DESC LIMIT 5) latest
  ),
  'unresolvedMigrations', (SELECT count(*) FROM public."_prisma_migrations"
    WHERE finished_at IS NULL AND rolled_back_at IS NULL),
  'schema', jsonb_build_object(
    'itemGroups', to_regclass('public."InventoryItemGroup"') IS NOT NULL,
    'erpTags', to_regclass('public."ErpTag"') IS NOT NULL,
    'articleTagLinks', to_regclass('public."InventoryArticleTag"') IS NOT NULL,
    'attributeTables', (SELECT count(*) FROM pg_tables WHERE schemaname = 'public'
      AND tablename IN ('InventoryAttributeGroup','InventoryAttributeDefinition','InventoryAttributeOption',
        'InventoryCategoryAttribute','InventoryArticleAttribute','InventoryArticleAttributeOption')),
    'legacyAttributeColumns', (SELECT coalesce(jsonb_agg(column_name ORDER BY column_name),'[]'::jsonb)
      FROM information_schema.columns WHERE table_schema='public' AND table_name='InventoryArticle'
        AND lower(column_name) ~ '(attribute|feature|specification|customfield)'),
    'dynamicFieldTables', (SELECT coalesce(jsonb_agg(tablename ORDER BY tablename),'[]'::jsonb)
      FROM pg_tables WHERE schemaname = 'public' AND lower(tablename) ~ '(customfield|fielddefinition)')
  ),
  'inventory', jsonb_build_object(
    'articles', (SELECT count(*) FROM public."InventoryArticle"),
    'categories', (SELECT count(*) FROM public."InventoryCategory"),
    'categoryLinks', (SELECT count(*) FROM public."InventoryArticleCategory"),
    'invalidCategoryLinks', (SELECT count(*) FROM public."InventoryArticleCategory" membership
      LEFT JOIN public."InventoryArticle" item
        ON (item."workspaceId",item."projectId",item.id) =
           (membership."workspaceId",membership."projectId",membership."articleId")
      LEFT JOIN public."InventoryCategory" category
        ON (category."workspaceId",category."projectId",category.id) =
           (membership."workspaceId",membership."projectId",membership."categoryId")
      WHERE item.id IS NULL OR category.id IS NULL),
    'primaryCategories', (SELECT count(*) FROM public."InventoryArticleCategory" WHERE "isPrimary"),
    'articleGroupLinks', (SELECT count(*) FROM public."InventoryArticle" a
      WHERE nullif(to_jsonb(a)->>'itemGroupId','') IS NOT NULL),
    'stockPositions', (SELECT count(*) FROM public."FinanceStockItem"),
    'stockMovements', (SELECT count(*) FROM public."FinanceStockMovement"),
    'persistedUnitsByDimension', (SELECT coalesce(jsonb_object_agg(dimension, total),'{}'::jsonb)
      FROM (SELECT dimension,count(*) total FROM public."InventoryUnit" GROUP BY dimension) counts)
  )
));

SELECT format(
  'SELECT %L AS "classification", count(*) AS "rows" FROM public.%I;',
  relation, relation
) FROM (VALUES ('InventoryItemGroup'), ('ErpTag'), ('InventoryArticleTag')) candidates(relation)
WHERE to_regclass(format('public.%I',relation)) IS NOT NULL
\gexec
ROLLBACK;
