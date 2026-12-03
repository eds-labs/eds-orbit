BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "PurchasingOrderCancellation" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  "cancelledBy" text NOT NULL,
  "cancelledAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("workspaceId","projectId","orderId",id),
  UNIQUE ("projectId","orderId"),
  UNIQUE ("projectId","requestId"),
  FOREIGN KEY ("workspaceId","projectId","orderId") REFERENCES "PurchasingOrder" ("workspaceId","projectId",id) ON DELETE CASCADE
);

CREATE TABLE "PurchasingOrderCancellationLine" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "cancellationId" uuid NOT NULL,
  "orderLineId" uuid NOT NULL,
  quantity numeric(18,6) NOT NULL CHECK (quantity > 0),
  "stockQuantity" int NOT NULL CHECK ("stockQuantity" > 0),
  PRIMARY KEY ("projectId","cancellationId","orderLineId"),
  FOREIGN KEY ("workspaceId","projectId","orderId","cancellationId")
    REFERENCES "PurchasingOrderCancellation" ("workspaceId","projectId","orderId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","orderId","orderLineId")
    REFERENCES "PurchasingOrderLine" ("workspaceId","projectId","orderId",id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX purchasing_cancellation_line_order_idx
  ON "PurchasingOrderCancellationLine" ("projectId","orderId","orderLineId");

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['PurchasingOrderCancellation', 'PurchasingOrderCancellationLine']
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
