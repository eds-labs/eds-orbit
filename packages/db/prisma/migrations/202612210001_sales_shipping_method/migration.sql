BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "SalesOfferDeliveryDetails"
  ADD COLUMN "shippingMethod" JSONB,
  DROP CONSTRAINT "SalesOfferDeliveryDetails_check",
  ADD CONSTRAINT "SalesOfferDeliveryDetails_check"
    CHECK ("deliveryTerms" IS NOT NULL OR "dispatchInstructions" IS NOT NULL OR "shippingMethod" IS NOT NULL);

ALTER TABLE "FinanceDelivery" ADD COLUMN "shippingMethod" JSONB;

COMMIT;
