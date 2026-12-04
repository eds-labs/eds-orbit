BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "SalesCustomerProfile"
  ADD COLUMN "registryCountry" text CHECK ("registryCountry" ~ '^[A-Z]{2}$'),
  ADD COLUMN "registryAuthority" text CHECK (char_length(btrim("registryAuthority")) BETWEEN 1 AND 160);

GRANT UPDATE ("registryCountry", "registryAuthority") ON "SalesCustomerProfile" TO orbit_app;

COMMIT;
