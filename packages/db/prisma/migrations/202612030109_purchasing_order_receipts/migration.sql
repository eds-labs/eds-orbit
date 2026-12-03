BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingOrderDraftLine"
  ADD CONSTRAINT purchasing_draft_line_scope_key UNIQUE ("workspaceId","projectId","id","articleId","position");

CREATE TABLE "PurchasingOrderNumber" (
  "projectId" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "lastNumber" int NOT NULL CHECK ("lastNumber" > 0),
  FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE
);

CREATE TABLE "PurchasingOrder" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "draftId" uuid NOT NULL,
  "supplierId" uuid NOT NULL,
  number int NOT NULL CHECK (number > 0),
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  "issuedBy" text NOT NULL,
  "issuedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "shipTo" jsonb NOT NULL CHECK (jsonb_typeof("shipTo") = 'object'),
  "promisedDeliveryOn" date,
  UNIQUE ("workspaceId","projectId",id),
  UNIQUE ("projectId","draftId"),
  UNIQUE ("projectId",number),
  UNIQUE ("projectId","requestId"),
  FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","draftId") REFERENCES "PurchasingOrderDraft" ("workspaceId","projectId",id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId","projectId","supplierId") REFERENCES "PurchasingSupplier" ("workspaceId","projectId",id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX purchasing_order_supplier_idx ON "PurchasingOrder" ("projectId","supplierId","issuedAt",id);
CREATE INDEX purchasing_order_page_idx ON "PurchasingOrder" ("projectId","issuedAt",id);

CREATE TABLE "PurchasingOrderLine" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "draftLineId" uuid NOT NULL,
  position int NOT NULL CHECK (position BETWEEN 1 AND 20),
  "articleId" uuid NOT NULL,
  "orderedBaseQuantity" int NOT NULL CHECK ("orderedBaseQuantity" > 0),
  UNIQUE ("workspaceId","projectId","orderId",id),
  UNIQUE ("projectId","orderId",position),
  UNIQUE ("projectId","draftLineId"),
  FOREIGN KEY ("workspaceId","projectId","orderId") REFERENCES "PurchasingOrder" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","draftLineId","articleId",position)
    REFERENCES "PurchasingOrderDraftLine" ("workspaceId","projectId",id,"articleId",position) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX purchasing_order_line_article_idx ON "PurchasingOrderLine" ("projectId","articleId","orderId");

CREATE TABLE "PurchasingReceipt" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  "receivedBy" text NOT NULL,
  "receivedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("workspaceId","projectId","orderId",id),
  UNIQUE ("projectId","requestId"),
  FOREIGN KEY ("workspaceId","projectId","orderId") REFERENCES "PurchasingOrder" ("workspaceId","projectId",id) ON DELETE CASCADE
);
CREATE INDEX purchasing_receipt_order_idx ON "PurchasingReceipt" ("projectId","orderId","receivedAt",id);

CREATE TABLE "PurchasingReceiptLine" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "receiptId" uuid NOT NULL,
  "orderLineId" uuid NOT NULL,
  "stockPositionId" uuid NOT NULL,
  quantity numeric(18,6) NOT NULL CHECK (quantity > 0),
  "stockQuantity" int NOT NULL CHECK ("stockQuantity" > 0),
  UNIQUE ("projectId","receiptId","orderLineId"),
  FOREIGN KEY ("workspaceId","projectId","orderId","receiptId") REFERENCES "PurchasingReceipt" ("workspaceId","projectId","orderId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","orderId","orderLineId") REFERENCES "PurchasingOrderLine" ("workspaceId","projectId","orderId",id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("projectId","stockPositionId") REFERENCES "FinanceStockItem" ("projectId",id) DEFERRABLE INITIALLY DEFERRED,
  -- Inventory must append the matching movement before the scope can commit.
  FOREIGN KEY ("projectId",id) REFERENCES "FinanceStockMovement" ("projectId",id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX purchasing_receipt_line_order_idx ON "PurchasingReceiptLine" ("projectId","orderId","orderLineId");

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'PurchasingOrderNumber', 'PurchasingOrder', 'PurchasingOrderLine', 'PurchasingReceipt', 'PurchasingReceiptLine'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY project_scope ON %I USING ("workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid) WITH CHECK ("workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid)',
      table_name
    );
  END LOOP;
END $$;

COMMIT;
