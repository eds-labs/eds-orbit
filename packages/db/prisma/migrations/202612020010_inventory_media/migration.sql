BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "File" ADD CONSTRAINT "inventory_file_scope_module_key"
  UNIQUE ("workspaceId", "projectId", id, "moduleId");

CREATE TABLE "InventoryMediaAsset" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('image','document','video')),
  "currentVersionId" uuid,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("workspaceId","projectId",id),
  UNIQUE ("workspaceId","projectId",id,kind),
  FOREIGN KEY ("workspaceId","projectId")
    REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE
);

CREATE TABLE "InventoryMediaVersion" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "assetId" uuid NOT NULL,
  number integer NOT NULL CHECK (number > 0),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 120),
  title text CHECK (length(title) <= 500),
  language text CHECK (language COLLATE "C" ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$'),
  "fileId" uuid,
  "fileModuleId" text NOT NULL DEFAULT 'inventory' CHECK ("fileModuleId" = 'inventory'),
  "externalUrl" text CHECK (length("externalUrl") <= 500 AND "externalUrl" LIKE 'https://%'),
  "issuedOn" date,
  "validFrom" date,
  "validUntil" date,
  issuer text CHECK (length(issuer) <= 500),
  "changeNote" text CHECK (length("changeNote") <= 2000),
  "predecessorId" uuid CHECK ("predecessorId" <> id),
  snapshot jsonb CHECK (jsonb_typeof(snapshot) = 'object' AND octet_length(snapshot::text) <= 1048576),
  generated boolean GENERATED ALWAYS AS (snapshot IS NOT NULL) STORED,
  "distributionSafe" boolean NOT NULL DEFAULT false,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdBy" text NOT NULL,
  UNIQUE ("workspaceId","projectId","assetId",id),
  UNIQUE ("projectId","assetId",number),
  CHECK (num_nonnulls("fileId","externalUrl") = 1),
  CHECK ("fileId" IS NOT NULL OR NOT "distributionSafe"),
  CHECK ("validFrom" <= "validUntil"),
  FOREIGN KEY ("workspaceId","projectId","assetId")
    REFERENCES "InventoryMediaAsset" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","assetId","predecessorId")
    REFERENCES "InventoryMediaVersion" ("workspaceId","projectId","assetId",id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId","projectId","fileId","fileModuleId")
    REFERENCES "File" ("workspaceId","projectId",id,"moduleId") DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX "inventory_media_version_file_idx" ON "InventoryMediaVersion" ("projectId","fileId");
ALTER TABLE "InventoryMediaAsset" ADD CONSTRAINT "inventory_media_current_version_fkey"
  FOREIGN KEY ("workspaceId","projectId",id,"currentVersionId")
  REFERENCES "InventoryMediaVersion" ("workspaceId","projectId","assetId",id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE "InventoryMediaAssignment" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "assetId" uuid NOT NULL,
  kind text NOT NULL,
  role text NOT NULL,
  "ownerKind" text NOT NULL,
  "articleId" uuid,
  "categoryId" uuid,
  "manufacturerId" uuid,
  "brandId" uuid,
  "variantGroupId" uuid,
  "posterAssetId" uuid,
  "posterVersionId" uuid,
  "posterKind" text NOT NULL DEFAULT 'image' CHECK ("posterKind" = 'image'),
  "ownerId" uuid GENERATED ALWAYS AS (coalesce("articleId","categoryId","manufacturerId","brandId","variantGroupId")) STORED,
  "sortOrder" integer NOT NULL DEFAULT 0 CHECK ("sortOrder" >= 0),
  main boolean NOT NULL DEFAULT false CHECK (NOT main OR kind = 'image'),
  visibility text NOT NULL DEFAULT 'internal' CHECK (visibility IN ('internal','external')),
  metadata jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(metadata) = 'array' AND octet_length(metadata::text) <= 262144),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  "legacyReferenceId" uuid,
  "detachedAt" timestamptz(3),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("workspaceId","projectId",id,"assetId"),
  CHECK (("posterAssetId" IS NULL) = ("posterVersionId" IS NULL)),
  CHECK ("posterAssetId" IS NULL OR kind = 'video'),
  CHECK (num_nonnulls("articleId","categoryId","manufacturerId","brandId","variantGroupId") = 1),
  CHECK (CASE "ownerKind"
    WHEN 'articles' THEN "articleId" IS NOT NULL
    WHEN 'categories' THEN "categoryId" IS NOT NULL
    WHEN 'manufacturers' THEN "manufacturerId" IS NOT NULL
    WHEN 'brands' THEN "brandId" IS NOT NULL
    WHEN 'variant-groups' THEN "variantGroupId" IS NOT NULL
    ELSE false END),
  CHECK (CASE kind
    WHEN 'image' THEN role IN ('product','detail','packaging','application','technical_drawing','dimension_drawing','logo','other_image')
    WHEN 'document' THEN role IN ('datasheet','manual','installation','safety_datasheet','certificate','conformity','warranty','maintenance','catalog','spare_parts','other_document')
    WHEN 'video' THEN role = 'product_video'
    ELSE false END),
  FOREIGN KEY ("workspaceId","projectId","assetId",kind)
    REFERENCES "InventoryMediaAsset" ("workspaceId","projectId",id,kind) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","posterAssetId","posterKind")
    REFERENCES "InventoryMediaAsset" ("workspaceId","projectId",id,kind) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId","projectId","posterAssetId","posterVersionId")
    REFERENCES "InventoryMediaVersion" ("workspaceId","projectId","assetId",id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId","projectId","articleId")
    REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","categoryId")
    REFERENCES "InventoryCategory" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","manufacturerId")
    REFERENCES "InventoryManufacturer" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","brandId")
    REFERENCES "InventoryBrand" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","variantGroupId")
    REFERENCES "InventoryVariantGroup" ("workspaceId","projectId",id) ON DELETE CASCADE
);
CREATE INDEX "inventory_media_owner_idx" ON "InventoryMediaAssignment" ("projectId","ownerKind","ownerId","sortOrder");
CREATE INDEX "inventory_media_asset_use_idx" ON "InventoryMediaAssignment" ("projectId","assetId");
CREATE UNIQUE INDEX "inventory_media_main_key"
  ON "InventoryMediaAssignment" ("projectId","ownerKind","ownerId") WHERE main AND "detachedAt" IS NULL;
CREATE UNIQUE INDEX "inventory_media_owner_asset_key"
  ON "InventoryMediaAssignment" ("projectId","ownerKind","ownerId","assetId") WHERE "detachedAt" IS NULL;
CREATE UNIQUE INDEX "inventory_media_legacy_key"
  ON "InventoryMediaAssignment" ("projectId","ownerKind","legacyReferenceId",kind)
  WHERE "legacyReferenceId" IS NOT NULL AND "detachedAt" IS NULL;

CREATE TABLE "InventoryMediaRelease" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "assignmentId" uuid NOT NULL,
  "assetId" uuid NOT NULL,
  "versionId" uuid NOT NULL,
  scope text NOT NULL CHECK (scope = 'public'),
  "releasedBy" text NOT NULL,
  "releasedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedBy" text,
  "revokedAt" timestamptz(3),
  CHECK (("revokedBy" IS NULL) = ("revokedAt" IS NULL)),
  FOREIGN KEY ("workspaceId","projectId","assignmentId","assetId")
    REFERENCES "InventoryMediaAssignment" ("workspaceId","projectId",id,"assetId") ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","assetId","versionId")
    REFERENCES "InventoryMediaVersion" ("workspaceId","projectId","assetId",id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX "inventory_media_release_version_idx" ON "InventoryMediaRelease" ("projectId","versionId");
CREATE UNIQUE INDEX "inventory_media_active_release_key"
  ON "InventoryMediaRelease" ("projectId","assignmentId") WHERE "revokedAt" IS NULL;

-- Seed only still-linked, in-scope Inventory files with a known owner. Preserve
-- original IDs, access paths, MIME metadata and validity exactly as recorded.
-- Legacy files have no AP01.4d format inspection and remain internal.
CREATE TEMP TABLE inventory_media_legacy ON COMMIT DROP AS
WITH legacy AS (
  SELECT doc."workspaceId", doc."projectId", doc.id AS "legacyReferenceId", doc."manufacturerId",
    NULL::uuid AS "brandId", doc."fileId", 'manufacturers' AS "ownerKind", 'document' AS kind,
    CASE doc.kind WHEN 'catalog' THEN 'catalog' WHEN 'technical' THEN 'datasheet'
      WHEN 'warranty' THEN 'warranty' ELSE 'other_document' END AS role,
    doc.label AS title, doc."validFrom", doc."validUntil", doc."createdAt" AS "assignedAt"
  FROM "InventoryManufacturerDocument" doc
  UNION ALL
  SELECT "workspaceId", "projectId", id, id, NULL, "logoFileId", 'manufacturers', 'image', 'logo',
    NULL, NULL, NULL, "updatedAt"
  FROM "InventoryManufacturer" WHERE "logoFileId" IS NOT NULL
  UNION ALL
  SELECT "workspaceId", "projectId", id, NULL, id, "logoFileId", 'brands', 'image', 'logo',
    NULL, NULL, NULL, "updatedAt"
  FROM "InventoryBrand" WHERE "logoFileId" IS NOT NULL
)
SELECT legacy.*, file."createdAt" AS "fileCreatedAt", file."createdBy",
  gen_random_uuid() AS "assetId", gen_random_uuid() AS "versionId",
  gen_random_uuid() AS "assignmentId",
  row_number() OVER (PARTITION BY legacy."projectId", legacy."ownerKind", legacy."manufacturerId", legacy."brandId"
                     ORDER BY legacy."assignedAt", legacy."legacyReferenceId") - 1 AS "sortOrder"
FROM legacy JOIN "File" file
  ON (file."workspaceId", file."projectId", file.id) = (legacy."workspaceId", legacy."projectId", legacy."fileId")
WHERE file."moduleId" = 'inventory' AND file."deletedAt" IS NULL;

INSERT INTO "InventoryMediaAsset" (id,"workspaceId","projectId",kind,"currentVersionId","createdAt")
SELECT "assetId","workspaceId","projectId",kind,"versionId","assignedAt" FROM inventory_media_legacy;

INSERT INTO "InventoryMediaVersion" (id,"workspaceId","projectId","assetId",number,label,title,"fileId",
  "validFrom","validUntil","createdAt","createdBy")
SELECT "versionId","workspaceId","projectId","assetId",1,'1',title,"fileId","validFrom","validUntil","fileCreatedAt","createdBy"
FROM inventory_media_legacy;

INSERT INTO "InventoryMediaAssignment" (id,"workspaceId","projectId","assetId",kind,role,"ownerKind",
  "manufacturerId","brandId","sortOrder","legacyReferenceId","createdAt","updatedAt")
SELECT "assignmentId","workspaceId","projectId","assetId",kind,role,"ownerKind",
  "manufacturerId","brandId","sortOrder","legacyReferenceId","assignedAt","assignedAt"
FROM inventory_media_legacy;

-- Complete deferred circular asset/version references before enabling RLS.
SET CONSTRAINTS ALL IMMEDIATE;

DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'InventoryMediaAsset','InventoryMediaVersion','InventoryMediaAssignment','InventoryMediaRelease'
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

CREATE FUNCTION inventory_preserve_referenced_media_file() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD."deletedAt" IS NULL AND NEW."deletedAt" IS NOT NULL AND EXISTS (
    SELECT 1 FROM public."InventoryMediaVersion"
    WHERE "workspaceId" = OLD."workspaceId" AND "projectId" = OLD."projectId" AND "fileId" = OLD.id
  ) THEN
    RAISE EXCEPTION 'File referenced by an inventory media version'
      USING ERRCODE = '23503', CONSTRAINT = 'inventory_media_version_file_active';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_preserve_referenced_media_file
  BEFORE UPDATE OF "deletedAt" ON "File"
  FOR EACH ROW EXECUTE FUNCTION inventory_preserve_referenced_media_file();

CREATE FUNCTION inventory_require_active_media_file() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW."fileId" IS NOT NULL THEN
    PERFORM 1 FROM public."File"
    WHERE "workspaceId" = NEW."workspaceId" AND "projectId" = NEW."projectId"
      AND id = NEW."fileId" AND "moduleId" = 'inventory' AND "deletedAt" IS NULL
    FOR NO KEY UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Inventory media file is unavailable'
        USING ERRCODE = '23503', CONSTRAINT = 'inventory_media_version_file_active';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_require_active_media_file
  BEFORE INSERT ON "InventoryMediaVersion"
  FOR EACH ROW EXECUTE FUNCTION inventory_require_active_media_file();

COMMIT;
