BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingReceiptLine" ADD CONSTRAINT purchasing_receipt_line_scope_key
  UNIQUE ("workspaceId","projectId","orderId",id);

CREATE TABLE "PurchasingSupplierReturn" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  "returnedBy" text NOT NULL,
  "returnedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  "destinationCountry" text NOT NULL CHECK ("destinationCountry" COLLATE "C" ~ '^[A-Z]{2}$'),
  UNIQUE ("workspaceId","projectId","orderId",id),
  UNIQUE ("projectId","requestId"),
  FOREIGN KEY ("workspaceId","projectId","orderId") REFERENCES "PurchasingOrder" ("workspaceId","projectId",id) ON DELETE CASCADE
);
CREATE INDEX purchasing_return_order_idx ON "PurchasingSupplierReturn" ("projectId","orderId","returnedAt",id);

CREATE TABLE "PurchasingSupplierReturnLine" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "returnId" uuid NOT NULL,
  "sourceReceiptLineId" uuid NOT NULL,
  quantity numeric(18,6) NOT NULL CHECK (quantity > 0),
  "stockQuantity" int NOT NULL CHECK ("stockQuantity" > 0),
  UNIQUE ("workspaceId","projectId","orderId",id),
  UNIQUE ("projectId","returnId","sourceReceiptLineId"),
  FOREIGN KEY ("workspaceId","projectId","orderId","returnId")
    REFERENCES "PurchasingSupplierReturn" ("workspaceId","projectId","orderId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","orderId","sourceReceiptLineId")
    REFERENCES "PurchasingReceiptLine" ("workspaceId","projectId","orderId",id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("projectId",id) REFERENCES "FinanceStockMovement" ("projectId",id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX purchasing_return_line_source_idx ON "PurchasingSupplierReturnLine" ("projectId","orderId","sourceReceiptLineId");

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['PurchasingSupplierReturn', 'PurchasingSupplierReturnLine']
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
