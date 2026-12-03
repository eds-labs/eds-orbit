BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplier"
  ADD COLUMN "dropshipFeeNetMicros" bigint,
  ADD COLUMN "dropshipFeeCurrency" text,
  ADD CONSTRAINT purchasing_supplier_dropshipping_fee_valid CHECK (
    ("dropshipFeeNetMicros" IS NULL AND "dropshipFeeCurrency" IS NULL)
    OR (
      "dropshipFeeNetMicros" IS NOT NULL AND "dropshipFeeCurrency" IS NOT NULL
      AND "dropshipFeeNetMicros" BETWEEN 0 AND 999999999999999999
      AND "dropshipFeeCurrency" ~ '^[A-Z]{3,4}$'
    )
  );

GRANT UPDATE ("dropshipFeeNetMicros", "dropshipFeeCurrency")
  ON "PurchasingSupplier" TO orbit_app;

COMMIT;
