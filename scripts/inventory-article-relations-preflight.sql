-- Aggregate-only release preflight. Run with psql -X -v ON_ERROR_STOP=1.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '2s';
SET LOCAL row_security = off;

SELECT migration_name, checksum FROM "_prisma_migrations"
WHERE migration_name ~ '^(2026120200[01][0-9]_|202612030001_inventory_trade_sets$|202612030002_inventory_article_relations$)'
  AND finished_at IS NOT NULL AND rolled_back_at IS NULL
ORDER BY started_at;
SELECT 'unresolved_migrations', count(*) FROM "_prisma_migrations"
WHERE finished_at IS NULL AND rolled_back_at IS NULL;

SELECT 'articles', count(*) FROM "InventoryArticle"
UNION ALL SELECT 'variant_groups', count(*) FROM "InventoryVariantGroup"
UNION ALL SELECT 'concrete_variants', count(*) FROM "InventoryVariant"
UNION ALL SELECT 'native_successors', count(*) FROM "InventoryArticle" WHERE "successorArticleId" IS NOT NULL
UNION ALL SELECT 'invalid_native_successors', count(*)
    FROM "InventoryArticle" source
    LEFT JOIN "InventoryArticle" target
      ON (target."workspaceId", target."projectId", target.id) =
        (source."workspaceId", source."projectId", source."successorArticleId")
   WHERE source."successorArticleId" IS NOT NULL
     AND (target.id IS NULL OR target.id = source.id)
UNION ALL SELECT 'legacy_stock_positions', count(*) FROM "FinanceStockItem"
UNION ALL SELECT 'legacy_offers', count(*) FROM "FinanceSaleOffer"
UNION ALL SELECT 'legacy_sales_orders', count(*) FROM "FinanceSaleOrder"
UNION ALL SELECT 'legacy_sales_lines', count(*) FROM "FinanceSaleLine"
UNION ALL SELECT 'legacy_media_versions', count(*) FROM "InventoryMediaVersion"
UNION ALL SELECT 'active_db_files', count(*) FROM "File" f JOIN "FileBlob" b USING ("workspaceId", "projectId", key) WHERE f."deletedAt" IS NULL
UNION ALL SELECT 'active_files_without_db_blob', count(*) FROM "File" f LEFT JOIN "FileBlob" b USING ("workspaceId", "projectId", key) WHERE f."deletedAt" IS NULL AND b.key IS NULL;

SELECT c.relname, l.mode, l.granted, count(*)
FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
WHERE l.pid IS DISTINCT FROM pg_backend_pid()
  AND c.relname IN ('InventoryArticle', 'InventoryVariant', 'InventoryVariantGroup',
                    'FinanceSaleOffer', 'FinanceSaleLine', 'FinanceStockItem',
                    'InventorySetDefinition', 'InventorySetVersion', 'InventorySetComponent',
                    'InventoryArticleRelation')
GROUP BY c.relname, l.mode, l.granted ORDER BY c.relname, l.mode;

ROLLBACK;
