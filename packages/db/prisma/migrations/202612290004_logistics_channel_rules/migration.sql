-- Existing rule revisions remain project-wide.
ALTER TABLE "LogisticsShippingRuleRevision" ADD COLUMN "channelId" UUID;

ALTER TABLE "LogisticsShippingRuleRevision"
  ADD CONSTRAINT "logistics_shipping_rule_channel_scope_fk"
  FOREIGN KEY ("workspaceId", "projectId", "channelId")
  REFERENCES "CommerceChannel" ("workspaceId", "projectId", "id")
  ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX "logistics_shipping_rule_channel_idx"
  ON "LogisticsShippingRuleRevision" ("workspaceId", "projectId", "channelId")
  WHERE "channelId" IS NOT NULL;

-- Retain the immutable creation tariff and append evidence when a channel parcel is edited.
ALTER TABLE "LogisticsShipmentTariff" ADD COLUMN "workflowVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "LogisticsShipmentTariff" DROP CONSTRAINT "logistics_shipment_tariff_shipment_key";
ALTER TABLE "LogisticsShipmentTariff"
  ADD CONSTRAINT "logistics_shipment_tariff_workflow_key"
  UNIQUE ("workspaceId", "projectId", "shipmentId", "workflowVersion");
