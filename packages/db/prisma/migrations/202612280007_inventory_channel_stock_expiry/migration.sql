ALTER TABLE "InventoryChannelAllocationLine" ADD COLUMN "expiryNotifiedAt" timestamptz(3);
CREATE INDEX inventory_channel_trace_expiry_idx ON "InventoryChannelAllocationLine" ("workspaceId", "projectId", "traceId")
  WHERE "traceId" IS NOT NULL AND "expiryNotifiedAt" IS NULL AND "releasedQuantity" < quantity;
GRANT UPDATE ("expiryNotifiedAt") ON "InventoryChannelAllocationLine" TO orbit_app;
