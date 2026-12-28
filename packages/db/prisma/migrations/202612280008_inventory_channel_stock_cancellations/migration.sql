ALTER TABLE "InventoryChannelAllocation"
  ADD COLUMN "pendingReconciliation" boolean NOT NULL DEFAULT false;
ALTER TABLE "InventoryChannelStockReceipt"
  ADD COLUMN evidence jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX inventory_channel_stock_cancel_idx
  ON "InventoryChannelStockReceipt" ("workspaceId", "projectId", "allocationId", (evidence->>'cancelOfRef'))
  WHERE kind = 'consumption' AND evidence ? 'cancelOfRef';
GRANT UPDATE ("pendingReconciliation") ON "InventoryChannelAllocation" TO orbit_app;
