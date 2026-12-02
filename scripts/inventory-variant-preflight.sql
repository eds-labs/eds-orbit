-- Aggregate-only release preflight. Run with psql -X -v ON_ERROR_STOP=1.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '2s';
SET LOCAL row_security = off;

SELECT migration_name, checksum FROM "_prisma_migrations"
WHERE migration_name ~ '^2026120200[01][0-9]_' AND finished_at IS NOT NULL AND rolled_back_at IS NULL
ORDER BY started_at;
SELECT 'unresolved', count(*) FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL;

SELECT 'groups', count(*) FROM "InventoryVariantGroup"
UNION ALL SELECT 'variants', count(*) FROM "InventoryVariant"
UNION ALL SELECT 'articles', count(*) FROM "InventoryArticle"
UNION ALL SELECT 'article_attributes', count(*) FROM "InventoryArticleAttribute"
UNION ALL SELECT 'article_categories', count(*) FROM "InventoryArticleCategory"
UNION ALL SELECT 'article_content', count(*) FROM "InventoryArticleContent"
UNION ALL SELECT 'group_media', count(*) FROM "InventoryMediaAssignment" WHERE "variantGroupId" IS NOT NULL AND "detachedAt" IS NULL
UNION ALL SELECT 'media_versions', count(*) FROM "InventoryMediaVersion"
UNION ALL SELECT 'active_db_files', count(*) FROM "File" f JOIN "FileBlob" b USING("workspaceId","projectId",key) WHERE f."deletedAt" IS NULL
UNION ALL SELECT 'active_files_without_db_blob', count(*) FROM "File" f LEFT JOIN "FileBlob" b USING("workspaceId","projectId",key)
  WHERE f."deletedAt" IS NULL AND b.key IS NULL;
ROLLBACK;
