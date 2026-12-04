BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplier"
  ADD COLUMN "defaultPurchaseCurrency" text,
  ADD CONSTRAINT purchasing_supplier_default_purchase_currency_valid
    CHECK ("defaultPurchaseCurrency" ~ '^[A-Z]{3,4}$');

ALTER TABLE "PurchasingOrderDraft"
  ADD COLUMN "defaultCurrencySupplierVersion" integer,
  ADD CONSTRAINT purchasing_draft_default_currency_supplier_version_valid
    CHECK ("defaultCurrencySupplierVersion" > 0);

GRANT UPDATE ("defaultPurchaseCurrency") ON "PurchasingSupplier" TO orbit_app;

COMMIT;
