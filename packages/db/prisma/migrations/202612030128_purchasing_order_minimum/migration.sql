BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplier"
  ADD COLUMN "orderMinimumCurrency" text,
  ADD COLUMN "minimumOrderNetMicros" bigint,
  ADD COLUMN "smallOrderSurchargeNetMicros" bigint,
  ADD CONSTRAINT purchasing_supplier_order_minimum_valid CHECK (
    ("orderMinimumCurrency" IS NULL AND "minimumOrderNetMicros" IS NULL
      AND "smallOrderSurchargeNetMicros" IS NULL)
    OR (
      "orderMinimumCurrency" IS NOT NULL AND "minimumOrderNetMicros" IS NOT NULL
      AND "orderMinimumCurrency" ~ '^[A-Z]{3,4}$'
      AND "minimumOrderNetMicros" BETWEEN 0 AND 999999999999999999
      AND ("smallOrderSurchargeNetMicros" IS NULL
        OR "smallOrderSurchargeNetMicros" BETWEEN 0 AND 999999999999999999)
    )
  );

ALTER TABLE "PurchasingOrder" ADD COLUMN "commercialAmounts" jsonb,
  ADD CONSTRAINT purchasing_order_commercial_amounts_object
    CHECK ("commercialAmounts" IS NULL OR jsonb_typeof("commercialAmounts") = 'object');

GRANT UPDATE ("orderMinimumCurrency", "minimumOrderNetMicros", "smallOrderSurchargeNetMicros")
  ON "PurchasingSupplier" TO orbit_app;

COMMIT;
