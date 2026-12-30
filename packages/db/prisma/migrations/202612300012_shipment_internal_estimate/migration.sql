ALTER TABLE "LogisticsShipmentTariff"
  ADD COLUMN "internalEstimate" JSONB,
  ADD COLUMN "costChannelId" UUID;

ALTER TABLE "LogisticsShipmentTariff"
  ADD CONSTRAINT "logistics_shipment_internal_estimate_object"
  CHECK ("internalEstimate" IS NULL OR jsonb_typeof("internalEstimate") = 'object');
