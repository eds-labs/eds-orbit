BEGIN;

SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplierReturn"
  ADD COLUMN "destinationAddress" JSONB,
  ADD CONSTRAINT "purchasing_return_address_country_matches"
    CHECK (
      "destinationAddress" IS NULL
      OR (
        jsonb_typeof("destinationAddress") = 'object'
        AND ("destinationAddress" #>> '{address,countryCode}')
          IS NOT DISTINCT FROM "destinationCountry"
      )
    );

COMMIT;
