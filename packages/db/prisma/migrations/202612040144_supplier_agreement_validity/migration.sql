BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplier"
  ADD COLUMN "agreementValidFrom" date,
  ADD COLUMN "agreementValidUntil" date,
  ADD CONSTRAINT "purchasing_supplier_agreement_validity_check" CHECK (
    ("agreementRevisionId" IS NOT NULL OR ("agreementValidFrom" IS NULL AND "agreementValidUntil" IS NULL))
    AND ("agreementValidUntil" IS NULL OR ("agreementValidFrom" IS NOT NULL AND "agreementValidUntil" >= "agreementValidFrom"))
  );

ALTER TABLE "PurchasingOrder" ADD COLUMN "agreementSnapshot" jsonb;

COMMIT;
