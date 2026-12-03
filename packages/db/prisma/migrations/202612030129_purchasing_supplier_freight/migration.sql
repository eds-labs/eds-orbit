BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplier"
  ADD COLUMN "freightCurrency" text,
  ADD COLUMN "freightNetMicros" bigint,
  ADD COLUMN "freeFreightMinimumNetMicros" bigint,
  ADD CONSTRAINT purchasing_supplier_freight_valid CHECK (
    ("freightCurrency" IS NULL AND "freightNetMicros" IS NULL AND "freeFreightMinimumNetMicros" IS NULL)
    OR (
      "freightCurrency" IS NOT NULL AND "freightNetMicros" IS NOT NULL
      AND "freightCurrency" ~ '^[A-Z]{3,4}$'
      AND "freightNetMicros" BETWEEN 0 AND 999999999999999999
      AND ("freeFreightMinimumNetMicros" IS NULL
        OR "freeFreightMinimumNetMicros" BETWEEN 0 AND 999999999999999999)
    )
  );

GRANT UPDATE ("freightCurrency", "freightNetMicros", "freeFreightMinimumNetMicros")
  ON "PurchasingSupplier" TO orbit_app;

COMMIT;
