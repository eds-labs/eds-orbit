BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplier"
  ADD COLUMN "agreementRevisionId" uuid,
  ADD CONSTRAINT "PurchasingSupplier_agreement_revision_fkey"
    FOREIGN KEY ("projectId", "agreementRevisionId")
    REFERENCES "FinanceContractRevision" ("projectId", "id");

GRANT UPDATE ("agreementRevisionId") ON "PurchasingSupplier" TO orbit_app;

COMMIT;
