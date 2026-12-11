BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceSaleOrder"
  ALTER COLUMN "offerId" DROP NOT NULL,
  ADD COLUMN "draftPartnerId" uuid,
  ADD COLUMN "draftRequestId" uuid,
  ADD COLUMN "draftRequestHash" text,
  ADD COLUMN "draftSnapshot" jsonb,
  ADD CONSTRAINT "FinanceSaleOrder_projectId_draftRequestId_key"
    UNIQUE ("projectId", "draftRequestId"),
  ADD CONSTRAINT "finance_sale_order_draft_partner_fk"
    FOREIGN KEY ("projectId", "draftPartnerId")
    REFERENCES "FinanceCounterparty" ("projectId", id)
    DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT "finance_sale_order_draft_shape_check"
    CHECK (
      (
        status = 'draft' AND "offerId" IS NULL AND NOT "directFulfillment"
        AND "draftPartnerId" IS NOT NULL AND "draftRequestId" IS NOT NULL
        AND "draftRequestHash" IS NOT NULL
        AND "draftRequestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'
        AND "draftSnapshot" IS NOT NULL AND jsonb_typeof("draftSnapshot") = 'object'
      )
      OR (
        status <> 'draft' AND "offerId" IS NOT NULL
        AND "draftPartnerId" IS NULL AND "draftRequestId" IS NULL
        AND "draftRequestHash" IS NULL AND "draftSnapshot" IS NULL
      )
    ) NOT VALID;

ALTER TABLE "FinanceSaleOrder"
  VALIDATE CONSTRAINT "finance_sale_order_draft_shape_check";

CREATE INDEX "finance_sale_order_draft_partner_idx"
  ON "FinanceSaleOrder" ("projectId", "draftPartnerId")
  WHERE "draftPartnerId" IS NOT NULL;

COMMIT;
