BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplier"
  ADD COLUMN "defaultPaymentTermId" uuid,
  ADD CONSTRAINT "PurchasingSupplier_payment_term_fkey"
    FOREIGN KEY ("workspaceId", "projectId", "defaultPaymentTermId")
    REFERENCES "FinancePaymentCondition" ("workspaceId", "projectId", "id");

GRANT UPDATE ("defaultPaymentTermId") ON "PurchasingSupplier" TO orbit_app;

COMMIT;
