BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "SalesInvoiceDraft"
  DROP CONSTRAINT "SalesInvoiceDraft_status_check",
  ADD COLUMN "issuedInvoiceId" uuid,
  ADD COLUMN "issueRequestId" uuid,
  ADD COLUMN "issueRequestHash" text CHECK ("issueRequestHash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT sales_invoice_draft_status_key CHECK (status IN ('draft', 'discarded', 'issued')),
  ADD CONSTRAINT sales_invoice_draft_issue_shape CHECK (
    (status = 'issued' AND "issuedInvoiceId" IS NOT NULL AND "issueRequestId" IS NOT NULL AND "issueRequestHash" IS NOT NULL)
    OR
    (status IN ('draft', 'discarded') AND "issuedInvoiceId" IS NULL AND "issueRequestId" IS NULL AND "issueRequestHash" IS NULL)
  ),
  ADD CONSTRAINT sales_invoice_draft_issue_request_key UNIQUE ("projectId", "issueRequestId"),
  ADD CONSTRAINT sales_invoice_draft_issued_invoice_key UNIQUE ("projectId", "issuedInvoiceId"),
  ADD CONSTRAINT sales_invoice_draft_issued_invoice_fk
    FOREIGN KEY ("workspaceId", "projectId", "issuedInvoiceId")
    REFERENCES "FinanceIssuedInvoice" ("workspaceId", "projectId", id)
    DEFERRABLE INITIALLY DEFERRED;

CREATE FUNCTION sales_invoice_draft_check_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status <> 'draft' OR NEW.version::bigint <> OLD.version::bigint + 1 THEN
    RAISE EXCEPTION 'Invalid invoice draft transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'issued' AND (
    NEW.snapshot IS DISTINCT FROM OLD.snapshot
    OR NOT EXISTS (
      SELECT 1 FROM "FinanceIssuedInvoice" issued
      WHERE (issued."workspaceId", issued."projectId", issued.id)
        = (NEW."workspaceId", NEW."projectId", NEW."issuedInvoiceId")
        AND issued."deliveryId" IS NULL
        AND issued.snapshot->>'draftId' = OLD.id::text
    )
  ) THEN
    RAISE EXCEPTION 'Issued invoice does not match the retained draft' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER sales_invoice_draft_transition
  BEFORE UPDATE ON "SalesInvoiceDraft"
  FOR EACH ROW EXECUTE FUNCTION sales_invoice_draft_check_transition();

GRANT UPDATE ("issuedInvoiceId", "issueRequestId", "issueRequestHash") ON "SalesInvoiceDraft" TO orbit_app;

COMMIT;
