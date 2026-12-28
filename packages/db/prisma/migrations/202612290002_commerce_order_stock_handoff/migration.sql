BEGIN;

ALTER TABLE "InventoryChannelAllocation"
  ADD COLUMN "transferredQuantity" int NOT NULL DEFAULT 0,
  ADD CHECK ("transferredQuantity" BETWEEN 0 AND "consumedQuantity");
ALTER TABLE "InventoryChannelAllocationLine"
  ADD COLUMN "transferredQuantity" int NOT NULL DEFAULT 0,
  ADD CHECK ("transferredQuantity" BETWEEN 0 AND "consumedQuantity");

CREATE TABLE "InventoryChannelHandoff" (
  "receiptId" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL, "orderLineId" uuid NOT NULL,
  "requestHash" char(64) NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  FOREIGN KEY ("receiptId") REFERENCES "InventoryChannelStockReceipt" (id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "orderId", "orderLineId")
    REFERENCES "FinanceSaleLine" ("workspaceId", "projectId", "orderId", id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX inventory_channel_handoff_order ON "InventoryChannelHandoff" ("workspaceId", "projectId", "orderId");
ALTER TABLE "InventoryChannelHandoff" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InventoryChannelHandoff" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "InventoryChannelHandoff" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
) WITH CHECK (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);
ALTER TABLE "InventoryChannelStockReceipt" ADD UNIQUE ("workspaceId", "projectId", id);
ALTER TABLE "InventoryChannelHandoff"
  ADD FOREIGN KEY ("workspaceId", "projectId", "receiptId") REFERENCES "InventoryChannelStockReceipt" ("workspaceId", "projectId", id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

CREATE OR REPLACE FUNCTION inventory_channel_bound(workspace uuid, project uuid, item uuid, trace uuid DEFAULT NULL)
RETURNS bigint LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(sum(quantity - "releasedQuantity" - "transferredQuantity"), 0)
  FROM public."InventoryChannelAllocationLine" line
  WHERE (line."workspaceId", line."projectId", line."itemId") = (workspace, project, item)
    AND line."releasedQuantity" < line.quantity AND (trace IS NULL OR line."traceId" = trace);
$$;

COMMIT;
