BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplierSource"
  ADD COLUMN "leadTimeDays" integer CHECK ("leadTimeDays" >= 0),
  ADD COLUMN "productUrl" text CHECK (char_length("productUrl") <= 2048 AND "productUrl" ~* '^https?://[^[:space:][:cntrl:]]+$');

GRANT UPDATE ("leadTimeDays", "productUrl") ON "PurchasingSupplierSource" TO orbit_app;

COMMIT;
