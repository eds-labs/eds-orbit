-- Aggregate-only AP01.3 preflight. Use an authorized migrator/read connection
-- with full visibility and psql -X -v ON_ERROR_STOP=1. No names, contact
-- details, filenames, user IDs, record identifiers or file contents are emitted.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL row_security = off;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';

WITH
  partners AS MATERIALIZED (
    SELECT id, "workspaceId", "projectId", roles, "normalizedName"
    FROM public."FinanceCounterparty"
  ),
  articles AS MATERIALIZED (
    SELECT a.id, a."workspaceId", a."projectId", to_jsonb(a) AS record
    FROM public."InventoryArticle" a
  ),
  company_scope AS (
    SELECT c.id, c."workspaceId", c."projectId",
           cp.id IS NULL AS missing_partner,
           cp.id IS NOT NULL AND (cp."workspaceId", cp."projectId") <>
                                 (c."workspaceId", c."projectId") AS foreign_partner
    FROM public."CrmCompany" c LEFT JOIN partners cp ON cp.id = c."counterpartyId"
  ),
  contact_scope AS (
    SELECT c.id, company.id IS NULL AS missing_company,
           company.id IS NOT NULL AND (company."workspaceId", company."projectId") <>
                                      (c."workspaceId", c."projectId") AS foreign_company
    FROM public."CrmContact" c LEFT JOIN company_scope company ON company.id = c."companyId"
  ),
  document_reference AS (
    SELECT d.id, f.id IS NULL AS missing_file,
           f.id IS NOT NULL AND (f."workspaceId", f."projectId") <>
                                (d."workspaceId", d."projectId") AS foreign_file
    FROM public."ClientDocumentVersion" d LEFT JOIN public."File" f ON f.id = d."fileId"
  )
SELECT jsonb_pretty(jsonb_build_object(
  'coverage', 'database_requires_unfiltered_rows',
  'partners', jsonb_build_object(
    'total', (SELECT count(*) FROM partners),
    'withCustomerRole', (SELECT count(*) FROM partners WHERE 'customer' = ANY(roles)),
    'withSupplierRole', (SELECT count(*) FROM partners WHERE 'supplier' = ANY(roles)),
    'withBothRoles', (SELECT count(*) FROM partners WHERE roles @> ARRAY['customer','supplier']),
    'normalizedNameCandidateGroups', (SELECT count(*) FROM (
      SELECT 1 FROM partners GROUP BY "projectId","normalizedName" HAVING count(*) > 1
    ) grouped),
    'outsideProjectScope', (SELECT count(*) FROM partners p
      LEFT JOIN public."Project" project ON (project."workspaceId",project.id)=(p."workspaceId",p."projectId")
      WHERE project.id IS NULL)
  ),
  'crm', jsonb_build_object(
    'companies', (SELECT count(*) FROM company_scope),
    'contacts', (SELECT count(*) FROM contact_scope),
    'missingCompanyPartner', (SELECT count(*) FROM company_scope WHERE missing_partner),
    'foreignCompanyPartner', (SELECT count(*) FROM company_scope WHERE foreign_partner),
    'missingContactCompany', (SELECT count(*) FROM contact_scope WHERE missing_company),
    'foreignContactCompany', (SELECT count(*) FROM contact_scope WHERE foreign_company)
  ),
  'files', jsonb_build_object(
    'inventoryActive', (SELECT count(*) FROM public."File" WHERE "moduleId"='inventory' AND "deletedAt" IS NULL),
    'inventoryDeleted', (SELECT count(*) FROM public."File" WHERE "moduleId"='inventory' AND "deletedAt" IS NOT NULL),
    'crmDocumentReferences', (SELECT count(*) FROM document_reference),
    'crmDocumentReferencesMissingFile', (SELECT count(*) FROM document_reference WHERE missing_file),
    'crmDocumentReferencesForeignFile', (SELECT count(*) FROM document_reference WHERE foreign_file)
  ),
  'inventory', jsonb_build_object(
    'articles', (SELECT count(*) FROM articles),
    'categoryAssignments', (SELECT count(*) FROM public."InventoryArticleCategory"),
    'primaryCategories', (SELECT count(*) FROM public."InventoryArticleCategory" WHERE "isPrimary"),
    'stockPositions', (SELECT count(*) FROM public."FinanceStockItem"),
    'stockMovements', (SELECT count(*) FROM public."FinanceStockMovement"),
    'legacyMakerText', (SELECT count(*) FROM articles
      WHERE nullif(btrim(coalesce(record->>'manufacturer',record->>'manufacturerName','')),'') IS NOT NULL),
    'legacyBrandText', (SELECT count(*) FROM articles
      WHERE nullif(btrim(coalesce(record->>'brand',record->>'brandName','')),'') IS NOT NULL),
    'legacyMpnText', (SELECT count(*) FROM articles
      WHERE nullif(btrim(coalesce(record->>'mpn',record->>'manufacturerArticleNumber','')),'') IS NOT NULL),
    'typedManufacturerReferences', (SELECT count(*) FROM articles WHERE record->>'manufacturerId' IS NOT NULL),
    'typedBrandReferences', (SELECT count(*) FROM articles WHERE record->>'brandId' IS NOT NULL),
    'typedMpnValues', (SELECT count(*) FROM articles WHERE record->>'manufacturerPartNumber' IS NOT NULL),
    'currentIdentifierRows', (SELECT count(*) FROM public."InventoryArticleIdentifier"),
    'legacyMpnAliasRows', (SELECT count(*) FROM public."InventoryArticleIdentifier"
      WHERE lower(kind) IN ('mpn','han','manufacturer_part_number','manufacturer_number'))
  ),
  'shape', jsonb_build_object(
    'sharedAddressPresent', to_regclass('public."BusinessPartnerAddress"') IS NOT NULL,
    'sharedContactPresent', to_regclass('public."BusinessPartnerContact"') IS NOT NULL,
    'manufacturerPresent', to_regclass('public."InventoryManufacturer"') IS NOT NULL,
    'brandPresent', to_regclass('public."InventoryBrand"') IS NOT NULL
  )
));

ROLLBACK;
