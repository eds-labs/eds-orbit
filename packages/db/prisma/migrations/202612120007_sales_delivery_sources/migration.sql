BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "SalesDeliverySource" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "deliveryId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "orderRevision" integer CHECK ("orderRevision" > 0),
  "orderReference" text NOT NULL CHECK (char_length("orderReference") > 0),
  PRIMARY KEY ("projectId", "deliveryId", "orderId"),
  FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId", "deliveryId")
    REFERENCES "FinanceDelivery" ("projectId", id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId", "orderId")
    REFERENCES "FinanceSaleOrder" ("projectId", id) ON DELETE CASCADE
);

CREATE INDEX sales_delivery_source_order_idx
  ON "SalesDeliverySource" ("projectId", "orderId", "deliveryId");

ALTER TABLE "SalesDeliverySource" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesDeliverySource" FORCE ROW LEVEL SECURITY;

CREATE POLICY delivery_source_project_scope ON "SalesDeliverySource"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

GRANT SELECT, INSERT ON "SalesDeliverySource" TO orbit_app;

COMMIT;
