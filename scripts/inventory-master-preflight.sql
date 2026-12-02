-- Aggregate-only AP01.4b preflight. Run with psql -X -v ON_ERROR_STOP=1 and
-- deliberate read access to the target database. The live pre-release baseline
-- for AP01.4b is AP01.5b; AP01.5a remains an observable earlier baseline.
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
      ORDER BY finished_at DESC LIMIT 7) latest
  ),
  'unresolvedMigrations', (SELECT count(*) FROM public."_prisma_migrations"
    WHERE finished_at IS NULL AND rolled_back_at IS NULL),
  'schema', jsonb_build_object(
    'variantGroups', to_regclass('public."InventoryVariantGroup"') IS NOT NULL,
    'variantMemberships', to_regclass('public."InventoryVariant"') IS NOT NULL,
    'taxClassDirectory', to_regclass('public."ErpTaxClass"') IS NOT NULL,
    'taxRelatedTables', (SELECT coalesce(jsonb_agg(tablename ORDER BY tablename),'[]'::jsonb)
      FROM pg_tables WHERE schemaname = 'public' AND lower(tablename) LIKE '%tax%'),
    'inventoryNoteAndMasterColumns', (SELECT coalesce(jsonb_agg(column_name ORDER BY column_name),'[]'::jsonb)
      FROM information_schema.columns WHERE table_schema='public' AND table_name='InventoryArticle'
        AND lower(column_name) ~ '(note|remark|status|lifecycle|tax|condition|stockmode)')
  ),
  'inventory', jsonb_build_object(
    'articles', (SELECT count(*) FROM public."InventoryArticle"),
    'articleProjects', (SELECT count(DISTINCT "projectId") FROM public."InventoryArticle"),
    'positions', (SELECT count(*) FROM public."FinanceStockItem"),
    'nonzeroPositions', (SELECT count(*) FROM public."FinanceStockItem" WHERE "onHand" <> 0),
    'reservedPositions', (SELECT count(*) FROM public."FinanceStockItem" WHERE reserved <> 0),
    'stockMovements', (SELECT count(*) FROM public."FinanceStockMovement"),
    'invalidStockLinks', (SELECT count(*) FROM public."FinanceStockItem" position
      LEFT JOIN public."InventoryArticle" item
        ON (item."workspaceId",item."projectId",item.id,item.sku,item.unit) =
           (position."workspaceId",position."projectId",position."articleId",position.sku,position.unit)
      WHERE item.id IS NULL),
    'categoryAssignments', (SELECT count(*) FROM public."InventoryArticleCategory"),
    'articleAttributeValues', (SELECT count(*) FROM public."InventoryArticleAttribute")
  ),
  'commercial', jsonb_build_object(
    'offers', (SELECT count(*) FROM public."FinanceSaleOffer"),
    'openOrders', (SELECT count(DISTINCT "orderId") FROM public."FinanceSaleLine"
      WHERE quantity > delivered + canceled),
    'openTrackedOrders', (SELECT count(DISTINCT "orderId") FROM public."FinanceSaleLine"
      WHERE "itemId" IS NOT NULL AND quantity > delivered + canceled),
    'nativeNonstockLines', (SELECT count(*) FROM public."FinanceSaleLine" WHERE "itemId" IS NULL),
    'deliveries', (SELECT count(*) FROM public."FinanceDelivery"),
    'issuedInvoices', (SELECT count(*) FROM public."FinanceIssuedInvoice"),
    'linkedIssuedInvoices', (SELECT count(*) FROM public."FinanceIssuedInvoice" WHERE "invoiceId" IS NOT NULL),
    'shipments', (SELECT count(*) FROM public."FinanceShipment"),
    'returnCases', (SELECT count(*) FROM public."FinanceReturnCase")
  )
));

SELECT format('SELECT %L AS structure, count(*) AS rows FROM public.%I;',
              relation, relation)
FROM (VALUES ('InventoryVariantGroup'),('InventoryVariant'),('ErpTaxClass')) candidate(relation)
WHERE to_regclass(format('public.%I',relation)) IS NOT NULL
\gexec
ROLLBACK;
