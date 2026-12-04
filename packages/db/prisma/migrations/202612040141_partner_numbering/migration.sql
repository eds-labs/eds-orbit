BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "SalesCustomerNumber"
  DROP CONSTRAINT "SalesCustomerNumber_lastNumber_check",
  ADD CONSTRAINT "SalesCustomerNumber_lastNumber_check" CHECK ("lastNumber" >= 0),
  ADD COLUMN "formatPrefix" text NOT NULL DEFAULT '' CHECK ("formatPrefix" COLLATE "C" ~ '^([A-Z][A-Z0-9]{0,11})?$'),
  ADD COLUMN "formatWidth" integer NOT NULL DEFAULT 1 CHECK ("formatWidth" BETWEEN 1 AND 12),
  ADD COLUMN "formatVersion" integer NOT NULL DEFAULT 1 CHECK ("formatVersion" > 0);

ALTER TABLE "PurchasingSupplierNumber"
  DROP CONSTRAINT "PurchasingSupplierNumber_lastNumber_check",
  ADD CONSTRAINT "PurchasingSupplierNumber_lastNumber_check" CHECK ("lastNumber" >= 0),
  ADD COLUMN "formatPrefix" text NOT NULL DEFAULT '' CHECK ("formatPrefix" COLLATE "C" ~ '^([A-Z][A-Z0-9]{0,11})?$'),
  ADD COLUMN "formatWidth" integer NOT NULL DEFAULT 1 CHECK ("formatWidth" BETWEEN 1 AND 12),
  ADD COLUMN "formatVersion" integer NOT NULL DEFAULT 1 CHECK ("formatVersion" > 0);

ALTER TABLE "SalesCustomerProfile"
  ADD COLUMN "formattedNumber" text CHECK ("formattedNumber" COLLATE "C" ~ '^([A-Z][A-Z0-9]{0,11}-)?[0-9]{1,12}$'),
  ADD COLUMN "legacyNumber" text CHECK ("legacyNumber" COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_./ -]{0,79}$'),
  ADD CONSTRAINT "SalesCustomerProfile_projectId_legacyNumber_key" UNIQUE ("projectId", "legacyNumber");

ALTER TABLE "PurchasingSupplier"
  ADD COLUMN "formattedNumber" text CHECK ("formattedNumber" COLLATE "C" ~ '^([A-Z][A-Z0-9]{0,11}-)?[0-9]{1,12}$'),
  ADD COLUMN "legacyNumber" text CHECK ("legacyNumber" COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_./ -]{0,79}$'),
  ADD CONSTRAINT "PurchasingSupplier_projectId_legacyNumber_key" UNIQUE ("projectId", "legacyNumber");

GRANT UPDATE ("formatPrefix", "formatWidth", "formatVersion")
  ON "SalesCustomerNumber", "PurchasingSupplierNumber" TO orbit_app;

GRANT UPDATE ("legacyNumber")
  ON "SalesCustomerProfile", "PurchasingSupplier" TO orbit_app;

COMMIT;
