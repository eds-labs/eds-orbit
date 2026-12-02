BEGIN;
SET LOCAL lock_timeout = '10s';

-- The existing untagged name remains the operational label and final fallback.
-- Only an explicit name edit binds a canonical name to a content language.
CREATE TABLE "InventoryArticleContent" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  locale text NOT NULL CHECK (locale COLLATE "C" ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$'),
  name text CHECK (length(btrim(name)) BETWEEN 1 AND 500),
  "shortDescription" text CHECK (length("shortDescription") <= 32000),
  "longDescription" jsonb CHECK (jsonb_typeof("longDescription") = 'object' AND octet_length("longDescription"::text) <= 524288),
  "technicalDescription" text CHECK (length("technicalDescription") <= 32000),
  "salesDescription" text CHECK (length("salesDescription") <= 32000),
  "purchaseDescription" text CHECK (length("purchaseDescription") <= 32000),
  "internalDescription" text CHECK (length("internalDescription") <= 32000),
  keywords jsonb CHECK (jsonb_typeof(keywords) = 'array' AND octet_length(keywords::text) <= 20000),
  "seoTitle" text CHECK (length("seoTitle") <= 4000),
  "seoDescription" text CHECK (length("seoDescription") <= 4000),
  slug text CHECK (length(slug) <= 120 AND slug !~ '[[:space:][:cntrl:]]'),
  "searchTerms" text[] NOT NULL DEFAULT ARRAY[]::text[],
  CONSTRAINT "inv_article_content_pkey" PRIMARY KEY ("projectId", "articleId", locale)
);
CREATE UNIQUE INDEX "inv_article_content_slug_key"
  ON "InventoryArticleContent" ("projectId", locale, slug) WHERE slug <> '';
CREATE INDEX "inv_article_content_search_idx"
  ON "InventoryArticleContent" USING gin ("searchTerms");

CREATE TABLE "InventoryCategoryContent" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "categoryId" uuid NOT NULL,
  locale text NOT NULL CHECK (locale COLLATE "C" ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$'),
  name text CHECK (length(btrim(name)) BETWEEN 1 AND 500),
  "shortDescription" text CHECK (length("shortDescription") <= 32000),
  "longDescription" jsonb CHECK (jsonb_typeof("longDescription") = 'object' AND octet_length("longDescription"::text) <= 524288),
  "seoTitle" text CHECK (length("seoTitle") <= 4000),
  "seoDescription" text CHECK (length("seoDescription") <= 4000),
  slug text CHECK (length(slug) <= 120 AND slug !~ '[[:space:][:cntrl:]]'),
  CONSTRAINT "inv_category_content_pkey" PRIMARY KEY ("projectId", "categoryId", locale)
);
CREATE UNIQUE INDEX "inv_category_content_slug_key"
  ON "InventoryCategoryContent" ("projectId", locale, slug) WHERE slug <> '';

DO $$
DECLARE
  relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['InventoryArticleContent', 'InventoryCategoryContent'] LOOP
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

-- Existing rows require no backfill. Keep locks on existing relations at the end.
ALTER TABLE "InventoryArticle"
  ADD COLUMN "canonicalNameLanguage" text
  CHECK ("canonicalNameLanguage" COLLATE "C" ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$');
ALTER TABLE "InventoryCategory"
  ADD COLUMN "canonicalNameLanguage" text
  CHECK ("canonicalNameLanguage" COLLATE "C" ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$');
ALTER TABLE "InventoryArticleContent"
  ADD CONSTRAINT "inv_article_content_article_fkey" FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", "id") ON DELETE CASCADE;
ALTER TABLE "InventoryCategoryContent"
  ADD CONSTRAINT "inv_category_content_category_fkey" FOREIGN KEY ("workspaceId", "projectId", "categoryId")
    REFERENCES "InventoryCategory" ("workspaceId", "projectId", "id") ON DELETE CASCADE;

COMMIT;
