BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "PurchasingReplacement" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "returnLineId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  quantity numeric(18,6) NOT NULL CHECK (quantity > 0),
  "stockQuantity" int NOT NULL CHECK ("stockQuantity" > 0),
  "supplierReference" text CHECK (length(btrim("supplierReference")) BETWEEN 1 AND 160),
  "approvedBy" text NOT NULL,
  "approvedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("workspaceId","projectId","orderId",id),
  UNIQUE ("projectId","requestId"),
  FOREIGN KEY ("workspaceId","projectId","orderId","returnLineId")
    REFERENCES "PurchasingSupplierReturnLine" ("workspaceId","projectId","orderId",id) ON DELETE CASCADE
);
CREATE INDEX purchasing_replacement_order_idx ON "PurchasingReplacement" ("projectId","orderId","approvedAt",id);
CREATE INDEX purchasing_replacement_return_idx ON "PurchasingReplacement" ("projectId","orderId","returnLineId");

CREATE TABLE "PurchasingReplacementReceipt" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "replacementId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  "stockPositionId" uuid NOT NULL,
  quantity numeric(18,6) NOT NULL CHECK (quantity > 0),
  "stockQuantity" int NOT NULL CHECK ("stockQuantity" > 0),
  "receivedBy" text NOT NULL,
  "receivedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("projectId","requestId"),
  FOREIGN KEY ("workspaceId","projectId","orderId","replacementId")
    REFERENCES "PurchasingReplacement" ("workspaceId","projectId","orderId",id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId","stockPositionId")
    REFERENCES "FinanceStockItem" ("projectId",id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("projectId",id) REFERENCES "FinanceStockMovement" ("projectId",id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX purchasing_replacement_receipt_idx
  ON "PurchasingReplacementReceipt" ("projectId","orderId","replacementId","receivedAt",id);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['PurchasingReplacement', 'PurchasingReplacementReceipt']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY project_scope ON %I USING ("workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid) WITH CHECK ("workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid)',
      table_name
    );
  END LOOP;
END $$;

COMMIT;
