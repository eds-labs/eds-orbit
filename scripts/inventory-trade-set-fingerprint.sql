-- Scoped application rows are read by the approved backup operator in the isolated restore.
-- Returns one count and digest per table. FileBlob includes a digest of every encrypted byte.
-- Existing offer and line digests exclude the new nullable AP01.6a fields.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '2min';
SET LOCAL lock_timeout = '2s';
SET LOCAL row_security = off;
SET LOCAL TIME ZONE 'UTC';

WITH rows ("relation", digest) AS (
  SELECT 'InventoryArticle', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "InventoryArticle" t
  UNION ALL
  SELECT 'InventoryArticleUnit', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "InventoryArticleUnit" t
  UNION ALL
  SELECT 'InventoryArticleIdentifier', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "InventoryArticleIdentifier" t
  UNION ALL
  SELECT 'InventoryArticleCategory', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "InventoryArticleCategory" t
  UNION ALL
  SELECT 'InventoryArticleContent', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "InventoryArticleContent" t
  UNION ALL
  SELECT 'InventoryVariantGroup', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "InventoryVariantGroup" t
  UNION ALL
  SELECT 'InventoryVariant', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "InventoryVariant" t
  UNION ALL
  SELECT 'InventoryVariantMaster', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "InventoryVariantMaster" t
  UNION ALL
  SELECT 'InventoryVariantGroupContent', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "InventoryVariantGroupContent" t
  UNION ALL
  SELECT 'InventoryVariantGroupAttribute', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "InventoryVariantGroupAttribute" t
  UNION ALL
  SELECT 'InventoryMediaAsset', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "InventoryMediaAsset" t
  UNION ALL
  SELECT 'InventoryMediaVersion', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "InventoryMediaVersion" t
  UNION ALL
  SELECT 'InventoryMediaAssignment', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "InventoryMediaAssignment" t
  UNION ALL
  SELECT 'InventoryMediaRelease', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "InventoryMediaRelease" t
  UNION ALL
  SELECT 'FinanceStockItem', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "FinanceStockItem" t
  UNION ALL
  SELECT 'FinanceStockMovement', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "FinanceStockMovement" t
  UNION ALL
  SELECT 'FinanceSaleOffer', encode(sha256(convert_to((to_jsonb(t) - ARRAY['setSnapshots'])::text, 'UTF8')), 'hex') FROM "FinanceSaleOffer" t
  UNION ALL
  SELECT 'FinanceSaleOrder', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "FinanceSaleOrder" t
  UNION ALL
  SELECT 'FinanceSaleLine', encode(sha256(convert_to((to_jsonb(t) - ARRAY['setVersionId','setSnapshot'])::text, 'UTF8')), 'hex') FROM "FinanceSaleLine" t
  UNION ALL
  SELECT 'FinanceDelivery', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "FinanceDelivery" t
  UNION ALL
  SELECT 'FinanceInvoice', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "FinanceInvoice" t
  UNION ALL
  SELECT 'FinanceIssuedInvoice', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "FinanceIssuedInvoice" t
  UNION ALL
  SELECT 'FinanceShipment', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "FinanceShipment" t
  UNION ALL
  SELECT 'File', encode(sha256(convert_to((to_jsonb(t))::text, 'UTF8')), 'hex') FROM "File" t
  UNION ALL
  SELECT 'FileBlob', encode(sha256(convert_to((jsonb_set(to_jsonb(t) - 'data', '{dataSha256}', to_jsonb(encode(sha256(data), 'hex'))))::text, 'UTF8')), 'hex') FROM "FileBlob" t
)
SELECT "relation", count(*), encode(sha256(convert_to(string_agg(digest, '' ORDER BY digest), 'UTF8')), 'hex')
FROM rows GROUP BY "relation" ORDER BY "relation";

ROLLBACK;
