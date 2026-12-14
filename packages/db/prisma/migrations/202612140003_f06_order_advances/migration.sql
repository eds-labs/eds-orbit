BEGIN;

CREATE TABLE "SalesAdvanceRequest" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "orderVersion" integer NOT NULL CHECK ("orderVersion" > 0),
  "partnerId" uuid NOT NULL,
  currency text NOT NULL CHECK (currency = 'EUR'),
  "requiredMicros" bigint NOT NULL CHECK ("requiredMicros" > 0 AND "requiredMicros" % 10000 = 0),
  "orderGrossMicros" bigint NOT NULL CHECK ("orderGrossMicros" >= "requiredMicros" AND "orderGrossMicros" % 10000 = 0),
  "profileVersion" text NOT NULL CHECK ("profileVersion" <> ''),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT sales_advance_request_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT sales_advance_request_revision_key UNIQUE ("workspaceId", "projectId", "orderId", "orderVersion"),
  CONSTRAINT sales_advance_request_project_fk FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CONSTRAINT sales_advance_request_order_fk FOREIGN KEY ("workspaceId", "projectId", "orderId")
    REFERENCES "FinanceSaleOrder" ("workspaceId", "projectId", id),
  CONSTRAINT sales_advance_request_partner_fk FOREIGN KEY ("projectId", "partnerId")
    REFERENCES "FinanceCounterparty" ("projectId", id)
);

CREATE TABLE "FinanceAdvanceReceipt" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "originRequestId" uuid NOT NULL,
  "partnerId" uuid NOT NULL,
  "bankAccountId" uuid NOT NULL,
  "sourceReference" text NOT NULL CHECK (length("sourceReference") BETWEEN 1 AND 128),
  "valueDate" date NOT NULL,
  "grossMicros" bigint NOT NULL CHECK ("grossMicros" > 0 AND "grossMicros" % 10000 = 0),
  "netMicros" bigint NOT NULL CHECK ("netMicros" > 0 AND "netMicros" % 10000 = 0),
  "taxMicros" bigint NOT NULL CHECK ("taxMicros" >= 0 AND "taxMicros" % 10000 = 0),
  "journalEntryId" uuid NOT NULL,
  "profileVersion" text NOT NULL CHECK ("profileVersion" <> ''),
  "documentNumber" text NOT NULL CHECK ("documentNumber" <> ''),
  pdf bytea NOT NULL CHECK (octet_length(pdf) > 0),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  "confirmationHash" text NOT NULL CHECK ("confirmationHash" ~ '^[0-9a-f]{64}$'),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT finance_advance_receipt_total_check CHECK ("netMicros" + "taxMicros" = "grossMicros"),
  CONSTRAINT finance_advance_receipt_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT finance_advance_receipt_source_key UNIQUE ("workspaceId", "projectId", "bankAccountId", "sourceReference"),
  CONSTRAINT finance_advance_receipt_journal_key UNIQUE ("workspaceId", "projectId", "journalEntryId"),
  CONSTRAINT finance_advance_receipt_document_key UNIQUE ("workspaceId", "projectId", "documentNumber"),
  CONSTRAINT finance_advance_receipt_project_fk FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CONSTRAINT finance_advance_receipt_request_fk FOREIGN KEY ("workspaceId", "projectId", "originRequestId")
    REFERENCES "SalesAdvanceRequest" ("workspaceId", "projectId", id),
  CONSTRAINT finance_advance_receipt_partner_fk FOREIGN KEY ("projectId", "partnerId")
    REFERENCES "FinanceCounterparty" ("projectId", id),
  CONSTRAINT finance_advance_receipt_bank_fk FOREIGN KEY ("projectId", "bankAccountId")
    REFERENCES "FinanceAccount" ("projectId", id),
  CONSTRAINT finance_advance_receipt_journal_fk FOREIGN KEY ("projectId", "journalEntryId")
    REFERENCES "FinanceJournalEntry" ("projectId", id)
);

CREATE INDEX finance_advance_receipt_partner_idx
  ON "FinanceAdvanceReceipt" ("workspaceId", "projectId", "partnerId");

CREATE TABLE "FinanceAdvanceAction" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "receiptId" uuid NOT NULL,
  sequence integer NOT NULL CHECK (sequence > 0),
  "requestId" uuid,
  kind text NOT NULL CHECK (kind IN ('allocate', 'deallocate', 'reverse')),
  "requestKey" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
  "journalEntryId" uuid,
  "reversalReference" text CHECK (length("reversalReference") BETWEEN 1 AND 128),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT finance_advance_action_reversal_check CHECK (
    (kind = 'reverse' AND "journalEntryId" IS NOT NULL AND "reversalReference" IS NOT NULL)
    OR (kind IN ('allocate', 'deallocate') AND "requestId" IS NOT NULL AND "journalEntryId" IS NULL AND "reversalReference" IS NULL)
  ),
  CONSTRAINT finance_advance_action_sequence_key UNIQUE ("workspaceId", "projectId", "receiptId", sequence),
  CONSTRAINT finance_advance_action_request_key UNIQUE ("workspaceId", "projectId", "requestKey"),
  CONSTRAINT finance_advance_action_reversal_key UNIQUE ("workspaceId", "projectId", "reversalReference"),
  CONSTRAINT finance_advance_action_project_fk FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CONSTRAINT finance_advance_action_receipt_fk FOREIGN KEY ("workspaceId", "projectId", "receiptId")
    REFERENCES "FinanceAdvanceReceipt" ("workspaceId", "projectId", id),
  CONSTRAINT finance_advance_action_request_fk FOREIGN KEY ("workspaceId", "projectId", "requestId")
    REFERENCES "SalesAdvanceRequest" ("workspaceId", "projectId", id),
  CONSTRAINT finance_advance_action_journal_fk FOREIGN KEY ("projectId", "journalEntryId")
    REFERENCES "FinanceJournalEntry" ("projectId", id)
);

CREATE INDEX finance_advance_action_order_idx
  ON "FinanceAdvanceAction" ("workspaceId", "projectId", "requestId");

DO $policies$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['SalesAdvanceRequest', 'FinanceAdvanceReceipt', 'FinanceAdvanceAction'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', target);
    EXECUTE format($policy$
      CREATE POLICY tenant ON %I USING (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      )
    $policy$, target);
  END LOOP;
END;
$policies$;

GRANT SELECT, INSERT ON "SalesAdvanceRequest", "FinanceAdvanceReceipt", "FinanceAdvanceAction" TO orbit_app;

COMMIT;
