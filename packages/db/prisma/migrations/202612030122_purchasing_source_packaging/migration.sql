BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplierSource"
  ADD COLUMN "packagingUnitCode" text
    CHECK ("packagingUnitCode" COLLATE "C" ~ '^[a-z][a-z0-9-]{0,31}$');

GRANT UPDATE ("packagingUnitCode") ON "PurchasingSupplierSource" TO orbit_app;

COMMIT;
