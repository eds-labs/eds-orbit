BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "PurchasingSupplierSource" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "supplierId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "supplierSku" text NOT NULL CHECK (length(btrim("supplierSku")) BETWEEN 1 AND 160),
  "supplierSkuNormalized" text NOT NULL CHECK (length(btrim("supplierSkuNormalized")) BETWEEN 1 AND 200),
  "supplierLabel" text CHECK (length(btrim("supplierLabel")) BETWEEN 1 AND 240),
  "active" boolean NOT NULL DEFAULT true,
  "preferred" boolean NOT NULL DEFAULT false,
  "version" int NOT NULL DEFAULT 1 CHECK ("version" > 0),
  CHECK (NOT "preferred" OR "active"),
  UNIQUE ("workspaceId", "projectId", "id"),
  CONSTRAINT purchasing_source_supplier_article_key UNIQUE ("projectId", "supplierId", "articleId"),
  CONSTRAINT purchasing_source_supplier_sku_key UNIQUE ("projectId", "supplierId", "supplierSkuNormalized"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "supplierId") REFERENCES "PurchasingSupplier" ("workspaceId", "projectId", "id"),
  FOREIGN KEY ("workspaceId", "projectId", "articleId") REFERENCES "InventoryArticle" ("workspaceId", "projectId", "id")
);
CREATE INDEX purchasing_source_article_active_idx ON "PurchasingSupplierSource" ("projectId", "articleId", "active");
CREATE UNIQUE INDEX purchasing_source_preferred_key ON "PurchasingSupplierSource" ("projectId", "articleId") WHERE "preferred";

ALTER TABLE "PurchasingSupplierSource" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PurchasingSupplierSource" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "PurchasingSupplierSource"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);
COMMIT;
