BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "SalesCustomerProfile"
  ADD COLUMN "defaultBusinessType" text CHECK ("defaultBusinessType" IN ('B2B', 'B2C'));

GRANT UPDATE ("defaultBusinessType") ON "SalesCustomerProfile" TO orbit_app;

COMMIT;
