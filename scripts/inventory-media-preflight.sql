-- Aggregate-only AP01.4d media preflight. Run with psql -X -v ON_ERROR_STOP=1.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL row_security = off;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';

WITH legacy_refs AS (
  SELECT 'manufacturer_document' AS kind, "workspaceId", "projectId", "fileId"
  FROM public."InventoryManufacturerDocument"
  UNION ALL
  SELECT 'manufacturer_logo', "workspaceId", "projectId", "logoFileId"
  FROM public."InventoryManufacturer" WHERE "logoFileId" IS NOT NULL
  UNION ALL
  SELECT 'brand_logo', "workspaceId", "projectId", "logoFileId"
  FROM public."InventoryBrand" WHERE "logoFileId" IS NOT NULL
), legacy_summary AS (
  SELECT r.kind, count(*) AS references, count(DISTINCT r."fileId") AS files,
    count(*) FILTER (WHERE f.id IS NULL OR f."deletedAt" IS NOT NULL OR f."moduleId" <> 'inventory') AS invalid
  FROM legacy_refs r
  LEFT JOIN public."File" f ON (f."workspaceId",f."projectId",f.id) = (r."workspaceId",r."projectId",r."fileId")
  GROUP BY r.kind
), file_summary AS (
  SELECT f."moduleId" AS module, count(*) AS files, sum(f.size) AS bytes,
    count(*) FILTER (WHERE b.key IS NOT NULL) AS database_blobs,
    count(*) FILTER (WHERE b.key IS NULL) AS without_database_blob
  FROM public."File" f
  LEFT JOIN public."FileBlob" b ON (b."workspaceId",b."projectId",b.key) = (f."workspaceId",f."projectId",f.key)
  WHERE f."deletedAt" IS NULL
  GROUP BY f."moduleId"
)
SELECT jsonb_pretty(jsonb_build_object(
  'recentSuccessfulMigrations', (
    SELECT jsonb_agg(jsonb_build_object('name',migration_name,'checksum',checksum) ORDER BY finished_at DESC)
    FROM (SELECT migration_name,checksum,finished_at FROM public."_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY finished_at DESC LIMIT 10) latest
  ),
  'unresolvedMigrations', (SELECT count(*) FROM public."_prisma_migrations"
    WHERE finished_at IS NULL AND rolled_back_at IS NULL),
  'schema', jsonb_build_object(
    'inventoryArticleContent', to_regclass('public."InventoryArticleContent"') IS NOT NULL,
    'inventoryCategoryContent', to_regclass('public."InventoryCategoryContent"') IS NOT NULL,
    'inventoryMediaAssets', to_regclass('public."InventoryMediaAsset"') IS NOT NULL,
    'inventoryMediaVersions', to_regclass('public."InventoryMediaVersion"') IS NOT NULL
  ),
  'inventory', jsonb_build_object(
    'articles', (SELECT count(*) FROM public."InventoryArticle"),
    'categories', (SELECT count(*) FROM public."InventoryCategory"),
    'variantGroups', (SELECT count(*) FROM public."InventoryVariantGroup"),
    'variantArticles', (SELECT count(*) FROM public."InventoryVariant"),
    'manufacturers', (SELECT count(*) FROM public."InventoryManufacturer"),
    'brands', (SELECT count(*) FROM public."InventoryBrand")
  ),
  'legacyReferences', (SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY kind),'[]'::jsonb) FROM legacy_summary l),
  'storage', (SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY module),'[]'::jsonb) FROM file_summary s),
  'crmDocumentVersions', (SELECT count(*) FROM public."ClientDocumentVersion")
));
ROLLBACK;
