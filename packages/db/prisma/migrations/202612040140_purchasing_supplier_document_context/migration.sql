BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingOrderDraft"
  ADD COLUMN "supplierDocumentSnapshot" jsonb;

COMMIT;
