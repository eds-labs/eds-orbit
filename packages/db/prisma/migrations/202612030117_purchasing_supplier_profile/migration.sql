BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplier"
  ADD COLUMN "legalForm" text CHECK (char_length(btrim("legalForm")) BETWEEN 1 AND 80 AND "legalForm" !~ '[[:cntrl:]]'),
  ADD COLUMN "website" text CHECK (char_length("website") <= 2048 AND "website" ~* '^https?://[^[:space:][:cntrl:]]+$');

GRANT UPDATE ("legalForm", "website") ON "PurchasingSupplier" TO orbit_app;

COMMIT;
