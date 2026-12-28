BEGIN;
ALTER TABLE "InventoryChannelAllocation"
  ADD COLUMN "consumedQuantity" integer NOT NULL DEFAULT 0,
  ADD COLUMN "releasedQuantity" integer NOT NULL DEFAULT 0,
  ADD COLUMN "consumptionSequence" integer NOT NULL DEFAULT 0 CHECK ("consumptionSequence" >= 0),
  ADD COLUMN "publicationSequence" integer NOT NULL DEFAULT 0 CHECK ("publicationSequence" >= 0),
  ADD COLUMN "observedQuantity" integer CHECK ("observedQuantity" >= 0),
  ADD COLUMN "publicationClosedThrough" integer CHECK ("publicationClosedThrough" >= 0),
  ADD COLUMN "validFrom" timestamptz(3),
  ADD COLUMN "validUntil" timestamptz(3),
  ADD CHECK ("consumedQuantity" >= 0 AND "releasedQuantity" >= 0 AND "consumedQuantity"::bigint + "releasedQuantity" <= quantity),
  ADD CHECK (("validFrom" IS NULL AND "validUntil" IS NULL) OR
    ("validFrom" IS NOT NULL AND "validUntil" IS NOT NULL AND "validUntil" > "validFrom"));
ALTER TABLE "InventoryChannelAllocationLine"
  ADD COLUMN "consumedQuantity" integer NOT NULL DEFAULT 0,
  ADD CHECK ("consumedQuantity" >= 0 AND "consumedQuantity"::bigint + "releasedQuantity" <= quantity);
CREATE TABLE "InventoryChannelStockReceipt" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "channelId" uuid NOT NULL,
  "allocationId" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('consumption', 'publication', 'reconciliation')),
  "requestRef" varchar(160) NOT NULL,
  "requestHash" char(64) NOT NULL,
  result jsonb NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT inventory_channel_stock_receipt_request_key UNIQUE ("workspaceId", "projectId", "channelId", kind, "requestRef"),
  FOREIGN KEY ("workspaceId", "projectId", "allocationId")
    REFERENCES "InventoryChannelAllocation" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "channelId")
    REFERENCES "CommerceChannel" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX inventory_channel_stock_receipt_allocation_idx
  ON "InventoryChannelStockReceipt" ("workspaceId", "projectId", "allocationId", "createdAt");
ALTER TABLE "InventoryChannelStockReceipt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InventoryChannelStockReceipt" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "InventoryChannelStockReceipt" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
) WITH CHECK (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);
GRANT SELECT, INSERT ON "InventoryChannelStockReceipt" TO orbit_app;
GRANT UPDATE (revision, "consumptionSequence", "publicationSequence", "consumedQuantity", "releasedQuantity", "observedQuantity", "publicationClosedThrough") ON "InventoryChannelAllocation" TO orbit_app;
GRANT UPDATE ("consumedQuantity", "releasedQuantity") ON "InventoryChannelAllocationLine" TO orbit_app;
COMMIT;
