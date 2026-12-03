BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "SalesCustomerProfile"
  ADD COLUMN "defaultCurrency" text CHECK ("defaultCurrency" COLLATE "C" ~ '^[A-Z]{3,4}$'),
  ADD COLUMN "defaultPaymentMethodId" uuid,
  ADD COLUMN "defaultPaymentTermId" uuid,
  ADD CONSTRAINT "SalesCustomerProfile_payment_method_fkey"
    FOREIGN KEY ("workspaceId", "projectId", "defaultPaymentMethodId")
    REFERENCES "FinancePaymentCondition" ("workspaceId", "projectId", "id"),
  ADD CONSTRAINT "SalesCustomerProfile_payment_term_fkey"
    FOREIGN KEY ("workspaceId", "projectId", "defaultPaymentTermId")
    REFERENCES "FinancePaymentCondition" ("workspaceId", "projectId", "id");

GRANT UPDATE ("defaultCurrency", "defaultPaymentMethodId", "defaultPaymentTermId") ON "SalesCustomerProfile" TO orbit_app;

COMMIT;
