BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "PurchasingOrderDraft" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "supplierId" uuid NOT NULL,
  "supplierName" text NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL,
  "currency" text NOT NULL CHECK ("currency" COLLATE "C" ~ '^[A-Z]{3,4}$'),
  "contentLanguage" text NOT NULL,
  "priceOn" date NOT NULL,
  "requestedDeliveryOn" date,
  "paymentTermSnapshot" jsonb CHECK (jsonb_typeof("paymentTermSnapshot") = 'object'),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("workspaceId", "projectId", "id"),
  CONSTRAINT purchasing_draft_request_key UNIQUE ("projectId", "requestId"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "supplierId") REFERENCES "PurchasingSupplier" ("workspaceId", "projectId", "id")
);
CREATE INDEX purchasing_draft_supplier_idx ON "PurchasingOrderDraft" ("projectId", "supplierId", "createdAt", "id");

CREATE TABLE "PurchasingOrderDraftLine" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "draftId" uuid NOT NULL,
  "position" int NOT NULL CHECK ("position" BETWEEN 1 AND 20),
  "supplierSourceId" uuid NOT NULL,
  "sourcePriceVersion" int NOT NULL CHECK ("sourcePriceVersion" > 1),
  "articleId" uuid NOT NULL,
  "articleSku" text NOT NULL,
  "articleName" text NOT NULL,
  "supplierSku" text NOT NULL,
  "description" text,
  "quantity" numeric(18, 6) NOT NULL CHECK ("quantity" > 0),
  "priceSnapshot" jsonb NOT NULL CHECK (jsonb_typeof("priceSnapshot") = 'object'),
  CONSTRAINT purchasing_draft_line_position_key UNIQUE ("projectId", "draftId", "position"),
  FOREIGN KEY ("workspaceId", "projectId", "draftId") REFERENCES "PurchasingOrderDraft" ("workspaceId", "projectId", "id") ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "supplierSourceId") REFERENCES "PurchasingSupplierSource" ("workspaceId", "projectId", "id"),
  FOREIGN KEY ("projectId", "supplierSourceId", "sourcePriceVersion") REFERENCES "PurchasingSourcePrice" ("projectId", "sourceId", "sourceVersion"),
  FOREIGN KEY ("workspaceId", "projectId", "articleId") REFERENCES "InventoryArticle" ("workspaceId", "projectId", "id")
);
CREATE INDEX purchasing_draft_line_article_idx ON "PurchasingOrderDraftLine" ("projectId", "articleId", "draftId");

ALTER TABLE "PurchasingOrderDraft" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PurchasingOrderDraft" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "PurchasingOrderDraft"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);

ALTER TABLE "PurchasingOrderDraftLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PurchasingOrderDraftLine" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "PurchasingOrderDraftLine"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);

COMMIT;
