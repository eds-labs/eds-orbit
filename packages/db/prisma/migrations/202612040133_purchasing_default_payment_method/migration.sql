BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplier"
  ADD COLUMN "defaultPaymentMethodId" uuid,
  ADD CONSTRAINT "PurchasingSupplier_payment_method_fkey"
    FOREIGN KEY ("workspaceId", "projectId", "defaultPaymentMethodId")
    REFERENCES "FinancePaymentCondition" ("workspaceId", "projectId", "id");

ALTER TABLE "PurchasingOrderDraft"
  ADD COLUMN "paymentMethodSnapshot" jsonb,
  ADD CONSTRAINT purchasing_draft_payment_method_snapshot_object
    CHECK (jsonb_typeof("paymentMethodSnapshot") = 'object');

GRANT UPDATE ("defaultPaymentMethodId") ON "PurchasingSupplier" TO orbit_app;

COMMIT;
