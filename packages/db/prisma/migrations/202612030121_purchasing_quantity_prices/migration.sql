BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSourcePrice"
  ADD COLUMN "validUntil" date,
  ADD COLUMN conditions jsonb,
  ADD CONSTRAINT purchasing_price_validity_range
    CHECK ("validUntil" >= "validFrom"),
  ADD CONSTRAINT purchasing_price_conditions_object
    CHECK (jsonb_typeof(conditions) = 'object');

COMMIT;
