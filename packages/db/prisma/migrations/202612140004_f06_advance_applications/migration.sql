BEGIN;

CREATE TABLE "FinanceAdvanceApplication" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "receiptId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "invoiceId" uuid NOT NULL,
  "journalEntryId" uuid NOT NULL,
  "grossMicros" bigint NOT NULL CHECK ("grossMicros" > 0 AND "grossMicros" % 10000 = 0),
  "netMicros" bigint NOT NULL CHECK ("netMicros" >= 0 AND "netMicros" % 10000 = 0),
  "taxMicros" bigint NOT NULL CHECK ("taxMicros" >= 0 AND "taxMicros" % 10000 = 0),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT finance_advance_application_total_check CHECK ("netMicros" + "taxMicros" = "grossMicros"),
  CONSTRAINT finance_advance_application_invoice_receipt_key UNIQUE ("workspaceId", "projectId", "invoiceId", "receiptId"),
  CONSTRAINT finance_advance_application_project_fk FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CONSTRAINT finance_advance_application_receipt_fk FOREIGN KEY ("workspaceId", "projectId", "receiptId")
    REFERENCES "FinanceAdvanceReceipt" ("workspaceId", "projectId", id),
  CONSTRAINT finance_advance_application_request_fk FOREIGN KEY ("workspaceId", "projectId", "requestId")
    REFERENCES "SalesAdvanceRequest" ("workspaceId", "projectId", id),
  CONSTRAINT finance_advance_application_invoice_fk FOREIGN KEY ("workspaceId", "projectId", "invoiceId")
    REFERENCES "FinanceInvoice" ("workspaceId", "projectId", id),
  CONSTRAINT finance_advance_application_journal_fk FOREIGN KEY ("projectId", "journalEntryId")
    REFERENCES "FinanceJournalEntry" ("projectId", id)
);

CREATE INDEX finance_advance_application_receipt_idx
  ON "FinanceAdvanceApplication" ("workspaceId", "projectId", "receiptId");

CREATE INDEX finance_advance_application_journal_idx
  ON "FinanceAdvanceApplication" ("workspaceId", "projectId", "journalEntryId");

ALTER TABLE "FinanceAdvanceApplication" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceAdvanceApplication" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceAdvanceApplication" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);

GRANT SELECT, INSERT ON "FinanceAdvanceApplication" TO orbit_app;

COMMIT;
