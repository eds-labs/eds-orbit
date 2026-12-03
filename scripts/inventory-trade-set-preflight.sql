-- Read-only release preflight. Run with psql -X -v ON_ERROR_STOP=1.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '2s';
SET LOCAL row_security = off;

SELECT migration_name, checksum FROM "_prisma_migrations"
WHERE migration_name ~ '^(2026120200[01][0-9]_|202612030001_inventory_trade_sets$)'
  AND finished_at IS NOT NULL AND rolled_back_at IS NULL
ORDER BY started_at;
SELECT 'unresolved_migrations', count(*) FROM "_prisma_migrations"
WHERE finished_at IS NULL AND rolled_back_at IS NULL;

SELECT 'articles', count(*) FROM "InventoryArticle"
UNION ALL SELECT 'preexisting_bundle_articles', count(*) FROM "InventoryArticle" WHERE "articleType" = 'bundle'
UNION ALL SELECT 'variant_groups', count(*) FROM "InventoryVariantGroup"
UNION ALL SELECT 'concrete_variants', count(*) FROM "InventoryVariant"
UNION ALL SELECT 'article_unit_assignments', count(*) FROM "InventoryArticleUnit"
UNION ALL SELECT 'stock_positions', count(*) FROM "FinanceStockItem"
UNION ALL SELECT 'positions_with_reservations', count(*) FROM "FinanceStockItem" WHERE reserved > 0
UNION ALL SELECT 'stock_movements', count(*) FROM "FinanceStockMovement"
UNION ALL SELECT 'sales_offers', count(*) FROM "FinanceSaleOffer"
UNION ALL SELECT 'sales_orders', count(*) FROM "FinanceSaleOrder"
UNION ALL SELECT 'sales_lines', count(*) FROM "FinanceSaleLine"
UNION ALL SELECT 'sales_deliveries', count(*) FROM "FinanceDelivery"
UNION ALL SELECT 'issued_invoices', count(*) FROM "FinanceIssuedInvoice"
UNION ALL SELECT 'shipments', count(*) FROM "FinanceShipment"
UNION ALL SELECT 'media_versions', count(*) FROM "InventoryMediaVersion"
UNION ALL SELECT 'active_db_files', count(*) FROM "File" f JOIN "FileBlob" b USING ("workspaceId", "projectId", key) WHERE f."deletedAt" IS NULL
UNION ALL SELECT 'active_files_without_db_blob', count(*) FROM "File" f LEFT JOIN "FileBlob" b USING ("workspaceId", "projectId", key) WHERE f."deletedAt" IS NULL AND b.key IS NULL;

SELECT c.relname, l.mode, l.granted, count(*)
FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
WHERE l.pid IS DISTINCT FROM pg_backend_pid()
  AND c.relname IN ('InventoryArticle', 'InventoryArticleUnit', 'InventoryUnit',
                    'FinanceSaleOffer', 'FinanceSaleLine', 'FinanceStockItem',
                    'FinanceStockMovement', 'InventorySetDefinition',
                    'InventorySetVersion', 'InventorySetComponent')
GROUP BY c.relname, l.mode, l.granted ORDER BY c.relname, l.mode;

ROLLBACK;
