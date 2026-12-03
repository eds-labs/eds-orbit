-- Aggregate-only Product Safety release preflight. Run with psql -X -v ON_ERROR_STOP=1.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '2s';
SET LOCAL row_security = off;

SELECT migration_name, checksum FROM "_prisma_migrations"
WHERE migration_name ~ '^(2026120200[01][0-9]_|20261203000[123]_)'
  AND finished_at IS NOT NULL AND rolled_back_at IS NULL
ORDER BY started_at;
SELECT 'unresolved_migrations', count(*) FROM "_prisma_migrations"
WHERE finished_at IS NULL AND rolled_back_at IS NULL;

SELECT 'articles', count(*) FROM "InventoryArticle"
UNION ALL SELECT 'articles_with_manufacturer', count(*) FROM "InventoryArticle" WHERE "manufacturerId" IS NOT NULL
UNION ALL SELECT 'manufacturers', count(*) FROM "InventoryManufacturer"
UNION ALL SELECT 'manufacturers_with_staff_reference', count(*) FROM "InventoryManufacturer" WHERE "responsibleUserId" IS NOT NULL
UNION ALL SELECT 'business_partners', count(*) FROM "FinanceCounterparty"
UNION ALL SELECT 'partner_addresses', count(*) FROM "BusinessPartnerAddress"
UNION ALL SELECT 'partner_contacts', count(*) FROM "BusinessPartnerContact"
UNION ALL SELECT 'crm_companies', count(*) FROM "CrmCompany"
UNION ALL SELECT 'crm_contacts', count(*) FROM "CrmContact"
UNION ALL SELECT 'concrete_variants', count(*) FROM "InventoryVariant"
UNION ALL SELECT 'legacy_stock_positions', count(*) FROM "FinanceStockItem"
UNION ALL SELECT 'legacy_sales_lines', count(*) FROM "FinanceSaleLine"
UNION ALL SELECT 'media_versions', count(*) FROM "InventoryMediaVersion"
UNION ALL SELECT 'active_media_releases', count(*) FROM "InventoryMediaRelease" WHERE "revokedAt" IS NULL
UNION ALL SELECT 'active_db_files', count(*) FROM "File" f JOIN "FileBlob" b USING ("workspaceId", "projectId", key) WHERE f."deletedAt" IS NULL
UNION ALL SELECT 'active_files_without_db_blob', count(*) FROM "File" f LEFT JOIN "FileBlob" b USING ("workspaceId", "projectId", key) WHERE f."deletedAt" IS NULL AND b.key IS NULL;

SELECT c.relname, l.mode, l.granted, count(*)
FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
WHERE l.pid IS DISTINCT FROM pg_backend_pid()
  AND c.relname IN ('InventoryArticle', 'InventoryVariant', 'InventoryManufacturer',
                    'BusinessPartnerAddress', 'BusinessPartnerContact', 'FinanceCounterparty',
                    'InventoryMediaAssignment', 'InventoryMediaVersion', 'InventoryMediaRelease',
                    'FinanceSaleOffer', 'FinanceSaleLine', 'File', 'FileBlob')
GROUP BY c.relname, l.mode, l.granted ORDER BY c.relname, l.mode;

ROLLBACK;
