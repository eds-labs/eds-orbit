BEGIN;
SET LOCAL lock_timeout = '10s';

-- Preserve notes on an individual partner deletion. The direct project cascade
-- still clears notes during project teardown before the deferred FK is checked.
ALTER TABLE "CrmPartnerNote"
  DROP CONSTRAINT "CrmPartnerNote_projectId_partnerId_fkey",
  ADD CONSTRAINT "CrmPartnerNote_projectId_partnerId_fkey"
    FOREIGN KEY ("projectId", "partnerId")
    REFERENCES "FinanceCounterparty" ("projectId", "id")
    DEFERRABLE INITIALLY DEFERRED;

COMMIT;
