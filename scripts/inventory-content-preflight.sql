-- Aggregate-only AP01.4c preflight. Run with psql -X -v ON_ERROR_STOP=1.
-- This supports the AP01.5b and AP01.4b baselines as well as a post-release check.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL row_security = off;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';

SELECT jsonb_pretty(jsonb_build_object(
  'recentSuccessfulMigrations', (
    SELECT jsonb_agg(jsonb_build_object('name', migration_name, 'checksum', checksum) ORDER BY finished_at DESC)
    FROM (SELECT migration_name, checksum, finished_at FROM public."_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
      ORDER BY finished_at DESC LIMIT 10) latest
  ),
  'unresolvedMigrations', (SELECT count(*) FROM public."_prisma_migrations"
    WHERE finished_at IS NULL AND rolled_back_at IS NULL),
  'schema', jsonb_build_object(
    'variantGroups', to_regclass('public."InventoryVariantGroup"') IS NOT NULL,
    'taxClassDirectory', to_regclass('public."ErpTaxClass"') IS NOT NULL,
    'articleContent', to_regclass('public."InventoryArticleContent"') IS NOT NULL,
    'categoryContent', to_regclass('public."InventoryCategoryContent"') IS NOT NULL,
    'salesTextColumns', (SELECT count(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'FinanceSaleLine'
      AND column_name IN ('articleName', 'salesDescription'))
  ),
  'inventory', jsonb_build_object(
    'articles', (SELECT count(*) FROM public."InventoryArticle"),
    'categories', (SELECT count(*) FROM public."InventoryCategory"),
    'positions', (SELECT count(*) FROM public."FinanceStockItem"),
    'categoryAssignments', (SELECT count(*) FROM public."InventoryArticleCategory"),
    'blankArticleNames', (SELECT count(*) FROM public."InventoryArticle" WHERE btrim(name) = ''),
    'blankCategoryNames', (SELECT count(*) FROM public."InventoryCategory" WHERE btrim(name) = '')
  ),
  'languageConfiguration', jsonb_build_object(
    'projects', (SELECT count(*) FROM public."Project"),
    'missingConfiguredDefault', (SELECT count(*) FROM public."Project"
      WHERE NOT language = ANY ("contentLanguages")),
    'overLanguageLimit', (SELECT count(*) FROM public."Project"
      WHERE cardinality("contentLanguages") > 20)
  ),
  'commercial', jsonb_build_object(
    'offers', (SELECT count(*) FROM public."FinanceSaleOffer"),
    'saleLines', (SELECT count(*) FROM public."FinanceSaleLine"),
    'issuedInvoices', (SELECT count(*) FROM public."FinanceIssuedInvoice"),
    'offersWithLanguage', (SELECT count(*) FROM public."FinanceSaleOffer"
      WHERE snapshot ->> 'contentLanguage' IS NOT NULL),
    'issuedInvoicesWithLanguage', (SELECT count(*) FROM public."FinanceIssuedInvoice"
      WHERE snapshot ->> 'contentLanguage' IS NOT NULL)
  )
));

SELECT format(
  'SELECT %L AS content_relation, count(*) AS rows FROM public.%I;',
  relation, relation
)
FROM (VALUES ('InventoryArticleContent'), ('InventoryCategoryContent')) candidate(relation)
WHERE to_regclass(format('public.%I', relation)) IS NOT NULL
\gexec
ROLLBACK;
