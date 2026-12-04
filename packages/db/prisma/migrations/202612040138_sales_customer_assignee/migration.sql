BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "SalesCustomerProfile"
  ADD COLUMN "assignedEmployeeUserId" text,
  ADD CONSTRAINT "SalesCustomerProfile_assignedEmployeeUserId_fkey"
    FOREIGN KEY ("assignedEmployeeUserId") REFERENCES "user"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "SalesCustomerProfile_assignedEmployeeUserId_idx"
  ON "SalesCustomerProfile" ("assignedEmployeeUserId");

GRANT UPDATE ("assignedEmployeeUserId") ON "SalesCustomerProfile" TO orbit_app;

COMMIT;
