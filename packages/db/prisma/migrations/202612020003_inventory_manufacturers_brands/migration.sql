BEGIN;
SET LOCAL lock_timeout = '10s';

-- Project IDs are globally unique. Each local row has a composite Project FK
-- in addition to its scoped partner/file FK and its forced RLS policy.
CREATE TABLE "BusinessPartnerAddress" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "partnerId" uuid NOT NULL,
  "kind" text NOT NULL DEFAULT 'business' CHECK ("kind" IN ('business', 'registered', 'postal', 'shipping')),
  "street" text NOT NULL CHECK (length(btrim("street")) BETWEEN 1 AND 160),
  "houseNumber" text,
  "extra" text,
  "postalCode" text NOT NULL CHECK (length(btrim("postalCode")) BETWEEN 1 AND 40),
  "city" text NOT NULL CHECK (length(btrim("city")) BETWEEN 1 AND 120),
  "region" text,
  "countryCode" text NOT NULL CHECK ("countryCode" COLLATE "C" ~ '^[A-Z]{2}$'),
  CONSTRAINT "BusinessPartnerAddress_project_fkey" FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  CONSTRAINT "BusinessPartnerAddress_partner_fkey" FOREIGN KEY ("projectId", "partnerId")
    REFERENCES "FinanceCounterparty" ("projectId", "id") ON DELETE CASCADE
);
CREATE INDEX "BusinessPartnerAddress_projectId_partnerId_idx" ON "BusinessPartnerAddress" ("projectId", "partnerId");

CREATE TABLE "BusinessPartnerContact" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "partnerId" uuid NOT NULL,
  "kind" text NOT NULL DEFAULT 'contact' CHECK ("kind" IN ('general', 'contact', 'support')),
  "name" text,
  "department" text,
  "jobTitle" text,
  "email" text,
  "phone" text,
  "preferred" boolean NOT NULL DEFAULT false,
  CONSTRAINT "BusinessPartnerContact_contact_present" CHECK (
    coalesce(nullif(btrim("name"), ''), nullif(btrim("email"), ''), nullif(btrim("phone"), '')) IS NOT NULL
  ),
  CONSTRAINT "BusinessPartnerContact_project_fkey" FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  CONSTRAINT "BusinessPartnerContact_partner_fkey" FOREIGN KEY ("projectId", "partnerId")
    REFERENCES "FinanceCounterparty" ("projectId", "id") ON DELETE CASCADE
);
CREATE INDEX "BusinessPartnerContact_projectId_partnerId_idx" ON "BusinessPartnerContact" ("projectId", "partnerId");
CREATE UNIQUE INDEX "BusinessPartnerContact_one_preferred" ON "BusinessPartnerContact" ("projectId", "partnerId") WHERE "preferred";

CREATE TABLE "InventoryManufacturer" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "partnerId" uuid NOT NULL,
  "displayName" text CHECK (length(btrim("displayName")) BETWEEN 1 AND 160),
  "website" text,
  "description" text,
  "active" boolean NOT NULL DEFAULT true,
  "responsibleUserId" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "logoFileId" uuid,
  "version" int NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("workspaceId", "projectId", "id"),
  UNIQUE ("projectId", "partnerId"),
  CONSTRAINT "InventoryManufacturer_project_fkey" FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  CONSTRAINT "InventoryManufacturer_partner_fkey" FOREIGN KEY ("projectId", "partnerId")
    REFERENCES "FinanceCounterparty" ("projectId", "id"),
  CONSTRAINT "InventoryManufacturer_logo_fkey" FOREIGN KEY ("projectId", "logoFileId")
    REFERENCES "File" ("projectId", "id") ON DELETE SET NULL ("logoFileId")
);
CREATE INDEX "InventoryManufacturer_projectId_logoFileId_idx" ON "InventoryManufacturer" ("projectId", "logoFileId");
CREATE INDEX "InventoryManufacturer_responsibleUserId_idx" ON "InventoryManufacturer" ("responsibleUserId");

CREATE TABLE "InventoryBrand" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "name" text NOT NULL CHECK (length(btrim("name")) BETWEEN 1 AND 160),
  "ownerPartnerId" uuid,
  "logoFileId" uuid,
  "website" text,
  "description" text,
  "active" boolean NOT NULL DEFAULT true,
  "version" int NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("workspaceId", "projectId", "id"),
  CONSTRAINT "InventoryBrand_project_fkey" FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  CONSTRAINT "InventoryBrand_owner_fkey" FOREIGN KEY ("projectId", "ownerPartnerId")
    REFERENCES "FinanceCounterparty" ("projectId", "id"),
  CONSTRAINT "InventoryBrand_logo_fkey" FOREIGN KEY ("projectId", "logoFileId")
    REFERENCES "File" ("projectId", "id") ON DELETE SET NULL ("logoFileId")
);
CREATE UNIQUE INDEX "InventoryBrand_project_normalized_name_key" ON "InventoryBrand" ("projectId", lower(btrim("name")));
CREATE INDEX "InventoryBrand_projectId_ownerPartnerId_idx" ON "InventoryBrand" ("projectId", "ownerPartnerId");
CREATE INDEX "InventoryBrand_projectId_logoFileId_idx" ON "InventoryBrand" ("projectId", "logoFileId");

CREATE TABLE "InventoryManufacturerBrand" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "manufacturerId" uuid NOT NULL,
  "brandId" uuid NOT NULL,
  PRIMARY KEY ("projectId", "manufacturerId", "brandId"),
  CONSTRAINT "InventoryManufacturerBrand_maker_fkey" FOREIGN KEY ("workspaceId", "projectId", "manufacturerId")
    REFERENCES "InventoryManufacturer" ("workspaceId", "projectId", "id") ON DELETE CASCADE,
  CONSTRAINT "InventoryManufacturerBrand_brand_fkey" FOREIGN KEY ("workspaceId", "projectId", "brandId")
    REFERENCES "InventoryBrand" ("workspaceId", "projectId", "id") ON DELETE CASCADE
);
CREATE INDEX "InventoryManufacturerBrand_projectId_brandId_idx" ON "InventoryManufacturerBrand" ("projectId", "brandId");

CREATE TABLE "InventoryManufacturerDocument" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "manufacturerId" uuid NOT NULL,
  "fileId" uuid NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('catalog', 'technical', 'warranty', 'other')),
  "label" text NOT NULL CHECK (length(btrim("label")) BETWEEN 1 AND 160),
  "validFrom" date,
  "validUntil" date,
  "version" int NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("projectId", "manufacturerId", "fileId"),
  CONSTRAINT "InventoryManufacturerDocument_dates_check" CHECK ("validFrom" <= "validUntil"),
  CONSTRAINT "InventoryManufacturerDocument_maker_fkey" FOREIGN KEY ("workspaceId", "projectId", "manufacturerId")
    REFERENCES "InventoryManufacturer" ("workspaceId", "projectId", "id") ON DELETE CASCADE,
  CONSTRAINT "InventoryManufacturerDocument_file_fkey" FOREIGN KEY ("projectId", "fileId")
    REFERENCES "File" ("projectId", "id") ON DELETE CASCADE
);
CREATE INDEX "InventoryManufacturerDocument_projectId_fileId_idx" ON "InventoryManufacturerDocument" ("projectId", "fileId");

DO $$
DECLARE
  relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'BusinessPartnerAddress', 'BusinessPartnerContact', 'InventoryManufacturer',
    'InventoryBrand', 'InventoryManufacturerBrand', 'InventoryManufacturerDocument'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', relation_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', relation_name);
    EXECUTE format($policy$
      CREATE POLICY project_scope ON %I
      USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
         AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
      WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
         AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
    $policy$, relation_name);
  END LOOP;
END $$;

-- Existing articles are deliberately left as-is. MPN is not a scanner alias
-- and cannot impose a uniqueness constraint on historic variants or packs.
ALTER TABLE "InventoryArticle"
  ADD COLUMN "manufacturerId" uuid,
  ADD COLUMN "brandId" uuid,
  ADD COLUMN "manufacturerPartNumber" text,
  ADD CONSTRAINT "InventoryArticle_manufacturer_fkey" FOREIGN KEY ("workspaceId", "projectId", "manufacturerId")
    REFERENCES "InventoryManufacturer" ("workspaceId", "projectId", "id"),
  ADD CONSTRAINT "InventoryArticle_brand_fkey" FOREIGN KEY ("workspaceId", "projectId", "brandId")
    REFERENCES "InventoryBrand" ("workspaceId", "projectId", "id"),
  ADD CONSTRAINT "InventoryArticle_manufacturerPartNumber_check" CHECK (
    length(btrim("manufacturerPartNumber")) BETWEEN 1 AND 160
    AND length("manufacturerPartNumber") <= 160
    AND "manufacturerPartNumber" COLLATE "C" !~ '[[:cntrl:]]'
  );
CREATE INDEX "InventoryArticle_project_manufacturer_mpn_idx"
  ON "InventoryArticle" ("projectId", "manufacturerId", "manufacturerPartNumber");
CREATE INDEX "InventoryArticle_projectId_brandId_idx" ON "InventoryArticle" ("projectId", "brandId");

COMMIT;
