BEGIN;

CREATE TABLE "InventoryArticle" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "sku" text NOT NULL,
  "name" text NOT NULL,
  "unit" text NOT NULL,
  "ean" text,
  "version" integer NOT NULL DEFAULT 1 CHECK ("version" > 0),
  CONSTRAINT "InventoryArticle_ean_check" CHECK (
    "ean" ~ '^[0-9]+$' AND length("ean") IN (8, 12, 13, 14)
  ),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  UNIQUE ("workspaceId", "projectId", "id"),
  UNIQUE ("workspaceId", "projectId", "id", "sku", "unit")
);
CREATE INDEX "InventoryArticle_projectId_sku_idx" ON "InventoryArticle" ("projectId", "sku");

CREATE TABLE "InventoryCategory" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "name" text NOT NULL,
  "parentId" uuid,
  "sortOrder" integer NOT NULL DEFAULT 0,
  CHECK ("id" <> "parentId"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  UNIQUE ("workspaceId", "projectId", "id"),
  FOREIGN KEY ("workspaceId", "projectId", "parentId") REFERENCES "InventoryCategory" ("workspaceId", "projectId", "id")
);
CREATE INDEX "InventoryCategory_projectId_parentId_sortOrder_idx" ON "InventoryCategory" ("projectId", "parentId", "sortOrder");

CREATE TABLE "InventoryArticleCategory" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "categoryId" uuid NOT NULL,
  PRIMARY KEY ("projectId", "articleId", "categoryId"),
  FOREIGN KEY ("workspaceId", "projectId", "articleId") REFERENCES "InventoryArticle" ("workspaceId", "projectId", "id") ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "categoryId") REFERENCES "InventoryCategory" ("workspaceId", "projectId", "id") ON DELETE CASCADE
);
CREATE INDEX "InventoryArticleCategory_projectId_categoryId_idx" ON "InventoryArticleCategory" ("projectId", "categoryId");

CREATE TABLE "ProjectListPreference" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "userId" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "listId" text NOT NULL,
  "preferences" jsonb NOT NULL,
  PRIMARY KEY ("projectId", "userId", "listId"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE
);
CREATE INDEX "ProjectListPreference_userId_idx" ON "ProjectListPreference" ("userId");

-- Copy one master per historical position. Similar SKU values alone are insufficient to link records.
-- The table owner can read every position for this backfill inside the transaction holding the DDL lock.
ALTER TABLE "FinanceStockItem" ADD COLUMN "articleId" uuid;
ALTER TABLE "FinanceStockItem" NO FORCE ROW LEVEL SECURITY;
CREATE TEMP TABLE inventory_article_backfill ON COMMIT DROP AS
SELECT "id" AS "stockId", gen_random_uuid() AS "articleId", "workspaceId", "projectId", "sku", "variant", "unit"
FROM "FinanceStockItem";
INSERT INTO "InventoryArticle" ("id", "workspaceId", "projectId", "sku", "name", "unit")
SELECT "articleId", "workspaceId", "projectId", "sku", "variant", "unit"
FROM inventory_article_backfill;
UPDATE "FinanceStockItem" AS stock SET "articleId" = copied."articleId"
FROM inventory_article_backfill AS copied WHERE stock."id" = copied."stockId";
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "FinanceStockItem" AS stock
    LEFT JOIN "InventoryArticle" AS article ON article."id" = stock."articleId"
    WHERE article."id" IS NULL OR article."workspaceId" <> stock."workspaceId"
      OR article."projectId" <> stock."projectId" OR article."sku" <> stock."sku"
      OR article."unit" <> stock."unit" OR article."name" <> stock."variant"
  ) OR (SELECT count(*) FROM "InventoryArticle") <> (SELECT count(*) FROM "FinanceStockItem") THEN
    RAISE EXCEPTION 'Inventory article backfill did not preserve the position-to-master mapping';
  END IF;
END;
$$;
ALTER TABLE "FinanceStockItem" FORCE ROW LEVEL SECURITY;
ALTER TABLE "FinanceStockItem" ALTER COLUMN "articleId" SET NOT NULL;
ALTER TABLE "FinanceStockItem" ADD CONSTRAINT "FinanceStockItem_article_fkey"
  FOREIGN KEY ("workspaceId", "projectId", "articleId", "sku", "unit")
  REFERENCES "InventoryArticle" ("workspaceId", "projectId", "id", "sku", "unit");
CREATE INDEX "FinanceStockItem_projectId_articleId_location_idx" ON "FinanceStockItem" ("projectId", "articleId", "location");
CREATE INDEX "FinanceStockItem_projectId_location_articleId_idx" ON "FinanceStockItem" ("projectId", "location", "articleId");

-- Keep old binaries able to create stock after an application rollback. This runs as the
-- caller using the same scoped RLS policy as an explicit article INSERT.
CREATE FUNCTION inventory_stock_legacy_article() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW."articleId" IS NULL THEN
    NEW."articleId" := gen_random_uuid();
    INSERT INTO public."InventoryArticle" ("id", "workspaceId", "projectId", "sku", "name", "unit")
    VALUES (NEW."articleId", NEW."workspaceId", NEW."projectId", NEW."sku", NEW."variant", NEW."unit");
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_stock_legacy_article BEFORE INSERT ON "FinanceStockItem"
FOR EACH ROW EXECUTE FUNCTION inventory_stock_legacy_article();

DO $$
DECLARE
  target text;
  scope_rule text := $rule$"workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid$rule$;
BEGIN
  FOREACH target IN ARRAY ARRAY['InventoryArticle', 'InventoryCategory', 'InventoryArticleCategory'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', target);
    EXECUTE format('CREATE POLICY tenant ON %I USING (%s) WITH CHECK (%s)', target, scope_rule, scope_rule);
  END LOOP;
  scope_rule := scope_rule || $rule$ AND "userId" = nullif(current_setting('app.user_id', true), '')$rule$;
  ALTER TABLE "ProjectListPreference" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "ProjectListPreference" FORCE ROW LEVEL SECURITY;
  EXECUTE format('CREATE POLICY member_scope ON "ProjectListPreference" USING (%s) WITH CHECK (%s)', scope_rule, scope_rule);
END;
$$;

COMMIT;
