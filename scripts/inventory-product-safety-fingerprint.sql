-- Business identities and contact history are additional to the trade-set fingerprint.
-- Return aggregate row digests only. User names, addresses and contact values stay in the database.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '2min';
SET LOCAL lock_timeout = '2s';
SET LOCAL row_security = off;
SET LOCAL TIME ZONE 'UTC';

WITH rows ("relation", digest) AS (
  SELECT 'FinanceCounterparty', encode(sha256(convert_to(to_jsonb(t)::text, 'UTF8')), 'hex') FROM "FinanceCounterparty" t
  UNION ALL
  SELECT 'BusinessPartnerAddress', encode(sha256(convert_to(to_jsonb(t)::text, 'UTF8')), 'hex') FROM "BusinessPartnerAddress" t
  UNION ALL
  SELECT 'BusinessPartnerContact', encode(sha256(convert_to(to_jsonb(t)::text, 'UTF8')), 'hex') FROM "BusinessPartnerContact" t
  UNION ALL
  SELECT 'CrmCompany', encode(sha256(convert_to(to_jsonb(t)::text, 'UTF8')), 'hex') FROM "CrmCompany" t
  UNION ALL
  SELECT 'CrmContact', encode(sha256(convert_to(to_jsonb(t)::text, 'UTF8')), 'hex') FROM "CrmContact" t
  UNION ALL
  SELECT 'InventoryManufacturer', encode(sha256(convert_to(to_jsonb(t)::text, 'UTF8')), 'hex') FROM "InventoryManufacturer" t
  UNION ALL
  SELECT 'InventoryManufacturerBrand', encode(sha256(convert_to(to_jsonb(t)::text, 'UTF8')), 'hex') FROM "InventoryManufacturerBrand" t
  UNION ALL
  SELECT 'InventoryManufacturerDocument', encode(sha256(convert_to(to_jsonb(t)::text, 'UTF8')), 'hex') FROM "InventoryManufacturerDocument" t
)
SELECT "relation", count(*), encode(sha256(convert_to(string_agg(digest, '' ORDER BY digest), 'UTF8')), 'hex')
FROM rows GROUP BY "relation" ORDER BY "relation";

ROLLBACK;
