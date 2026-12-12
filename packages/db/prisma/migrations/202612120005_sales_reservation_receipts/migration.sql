BEGIN;
SET LOCAL lock_timeout = '10s';

-- The existing Inventory movement is both the stock entry and the request
-- receipt. Earlier movements retain their amounts, identity and append-only grants.
ALTER TABLE "FinanceStockMovement"
  ADD COLUMN "reservationReceipt" jsonb
  CHECK ("reservationReceipt" IS NULL OR jsonb_typeof("reservationReceipt") = 'object');

COMMIT;
