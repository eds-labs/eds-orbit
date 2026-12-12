BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "SalesInvoiceCorrection" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "originalInvoiceId" uuid NOT NULL,
  "financeInvoiceId" uuid NOT NULL,
  "appliedCreditInvoiceId" uuid,
  "customerCreditInvoiceId" uuid,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
  number text NOT NULL CHECK (char_length(number) BETWEEN 1 AND 80),
  "issueDate" date NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3,4}$'),
  kind text NOT NULL CHECK (kind IN ('quantity', 'value')),
  "taxTreatment" text NOT NULL CHECK ("taxTreatment" = 'original_tax'),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 500),
  lines jsonb NOT NULL CHECK (jsonb_array_length(lines) BETWEEN 1 AND 100),
  "netMicros" bigint NOT NULL CHECK ("netMicros" >= 0),
  "taxMicros" bigint NOT NULL CHECK ("taxMicros" >= 0),
  "appliedAmountMicros" bigint NOT NULL CHECK ("appliedAmountMicros" >= 0),
  "customerCreditAmountMicros" bigint NOT NULL CHECK ("customerCreditAmountMicros" >= 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" text NOT NULL,
  CONSTRAINT sales_correction_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT sales_correction_request_key UNIQUE ("projectId", "requestId"),
  CONSTRAINT sales_correction_number_key UNIQUE ("projectId", number),
  CONSTRAINT sales_correction_applied_key UNIQUE ("projectId", "appliedCreditInvoiceId"),
  CONSTRAINT sales_correction_credit_key UNIQUE ("projectId", "customerCreditInvoiceId"),
  CONSTRAINT sales_correction_original_fk FOREIGN KEY ("workspaceId", "projectId", "originalInvoiceId")
    REFERENCES "FinanceIssuedInvoice" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT sales_correction_finance_fk FOREIGN KEY ("projectId", "financeInvoiceId")
    REFERENCES "FinanceInvoice" ("projectId", id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT sales_correction_applied_fk FOREIGN KEY ("projectId", "appliedCreditInvoiceId")
    REFERENCES "FinanceInvoice" ("projectId", id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT sales_correction_customer_credit_fk FOREIGN KEY ("projectId", "customerCreditInvoiceId")
    REFERENCES "FinanceInvoice" ("projectId", id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT sales_correction_amount_check CHECK (
    "netMicros" + "taxMicros" > 0
    AND "netMicros" + "taxMicros" = "appliedAmountMicros" + "customerCreditAmountMicros"
    AND ("appliedCreditInvoiceId" IS NOT NULL) = ("appliedAmountMicros" > 0)
    AND ("customerCreditInvoiceId" IS NOT NULL) = ("customerCreditAmountMicros" > 0)
    AND ("appliedCreditInvoiceId" IS NULL OR "appliedCreditInvoiceId" <> "financeInvoiceId")
    AND ("customerCreditInvoiceId" IS NULL OR "customerCreditInvoiceId" <> "financeInvoiceId")
    AND ("appliedCreditInvoiceId" IS NULL OR "customerCreditInvoiceId" IS NULL
         OR "appliedCreditInvoiceId" <> "customerCreditInvoiceId")
  )
);

CREATE INDEX sales_correction_original_idx
  ON "SalesInvoiceCorrection" ("workspaceId", "projectId", "originalInvoiceId", "createdAt");
CREATE INDEX sales_correction_finance_idx
  ON "SalesInvoiceCorrection" ("projectId", "financeInvoiceId");

ALTER TABLE "SalesInvoiceCorrection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesInvoiceCorrection" FORCE ROW LEVEL SECURITY;
CREATE POLICY sales_correction_scope ON "SalesInvoiceCorrection"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

CREATE FUNCTION sales_correction_validate_posting() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  original_counterparty uuid;
BEGIN
  SELECT original."counterpartyId" INTO original_counterparty
  FROM "FinanceIssuedInvoice" issued
  JOIN "FinanceInvoice" original
    ON (original."workspaceId", original."projectId", original.id) =
       (issued."workspaceId", issued."projectId", issued."invoiceId")
  WHERE (issued."workspaceId", issued."projectId", issued.id) =
        (NEW."workspaceId", NEW."projectId", NEW."originalInvoiceId")
    AND original.id = NEW."financeInvoiceId"
    AND original.currency = NEW.currency
    AND original.direction = 'receivable'
    AND original.kind = 'invoice'
    AND original.status <> 'void'
    AND original."issueDate" <= NEW."issueDate";

  IF original_counterparty IS NULL OR EXISTS (
    SELECT 1
    FROM (
      VALUES
        (NEW."appliedCreditInvoiceId", NEW."appliedAmountMicros", NEW."financeInvoiceId"),
        (NEW."customerCreditInvoiceId", NEW."customerCreditAmountMicros", NULL::uuid)
    ) AS posting(id, amount, credited)
    WHERE posting.id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "FinanceInvoice" credit
      WHERE (credit."workspaceId", credit."projectId", credit.id) =
            (NEW."workspaceId", NEW."projectId", posting.id)
        AND credit."counterpartyId" = original_counterparty
        AND credit."issueDate" = NEW."issueDate"
        AND credit."creditsInvoiceId" IS NOT DISTINCT FROM posting.credited
        AND credit."totalMicros" = posting.amount
        AND credit.currency = NEW.currency
        AND credit.direction = 'receivable'
        AND credit.kind = 'credit_note'
        AND credit.status <> 'void'
    )
  ) THEN
    RAISE EXCEPTION 'A Sales correction requires its matching Finance postings' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER sales_correction_validate_posting
  BEFORE INSERT ON "SalesInvoiceCorrection"
  FOR EACH ROW EXECUTE FUNCTION sales_correction_validate_posting();

REVOKE UPDATE, DELETE ON "SalesInvoiceCorrection" FROM orbit_app;
GRANT SELECT, INSERT ON "SalesInvoiceCorrection" TO orbit_app;

COMMIT;
