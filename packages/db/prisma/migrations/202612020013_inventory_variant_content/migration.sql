BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "InventoryVariantGroupContent" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "groupId" uuid NOT NULL,
  locale text NOT NULL CHECK (locale COLLATE "C" ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  "shortDescription" text CHECK (char_length("shortDescription") <= 2000),
  "longDescription" jsonb CHECK (jsonb_typeof("longDescription") = 'object'
                             AND octet_length("longDescription"::text) <= 128000),
  "technicalDescription" text CHECK (char_length("technicalDescription") <= 12000),
  "salesDescription" text CHECK (char_length("salesDescription") <= 12000),
  "purchaseDescription" text CHECK (char_length("purchaseDescription") <= 2000),
  name text CHECK (char_length(name) BETWEEN 1 AND 240),
  "internalDescription" text CHECK (char_length("internalDescription") <= 12000),
  keywords jsonb CHECK (jsonb_typeof(keywords) = 'array' AND jsonb_array_length(keywords) <= 40),
  "seoTitle" text CHECK (char_length("seoTitle") <= 300),
  "seoDescription" text CHECK (char_length("seoDescription") <= 1000),
  "nameTerms" text[] NOT NULL DEFAULT '{}',
  "keywordTerms" text[] NOT NULL DEFAULT '{}',
  CONSTRAINT inv_variant_group_content_pkey PRIMARY KEY ("projectId","groupId",locale),
  FOREIGN KEY ("workspaceId","projectId","groupId")
    REFERENCES "InventoryVariantGroup" ("workspaceId","projectId",id) ON DELETE CASCADE
);

ALTER TABLE "InventoryVariantGroupContent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InventoryVariantGroupContent" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "InventoryVariantGroupContent"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);
COMMIT;
