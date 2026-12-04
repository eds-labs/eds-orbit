BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinancePaymentCondition"
  ADD COLUMN installments jsonb,
  ADD CONSTRAINT "finance_payment_condition_installments_shape" CHECK (
    installments IS NULL OR (
      kind = 'term' AND "discountDays" IS NULL AND
      CASE WHEN jsonb_typeof(installments) = 'array'
        THEN jsonb_array_length(installments) BETWEEN 2 AND 12
        ELSE false
      END
    )
  );

GRANT UPDATE (installments) ON "FinancePaymentCondition" TO orbit_app;

COMMIT;
