BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplier"
  ADD COLUMN "defaultLeadTimeDays" integer CHECK ("defaultLeadTimeDays" >= 0);

GRANT UPDATE ("defaultLeadTimeDays") ON "PurchasingSupplier" TO orbit_app;

COMMIT;
