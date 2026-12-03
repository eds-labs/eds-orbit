BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplier"
  ADD COLUMN "dropshipEnabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN "dropshipCountries" text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD CONSTRAINT purchasing_supplier_dropshipping_destinations
    CHECK (cardinality("dropshipCountries") <= 249
      AND array_position("dropshipCountries", NULL) IS NULL
      AND (NOT "dropshipEnabled" OR cardinality("dropshipCountries") > 0));

ALTER TABLE "PurchasingSupplierSource"
  ADD COLUMN "dropshipEnabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN "dropshipCountries" text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD CONSTRAINT purchasing_source_dropshipping_destinations
    CHECK (cardinality("dropshipCountries") <= 249
      AND array_position("dropshipCountries", NULL) IS NULL);

GRANT UPDATE ("dropshipEnabled", "dropshipCountries")
  ON "PurchasingSupplier", "PurchasingSupplierSource" TO orbit_app;

COMMIT;
