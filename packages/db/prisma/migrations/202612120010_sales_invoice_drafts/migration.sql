BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "SalesInvoiceDraft" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "deliveryId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'discarded')),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" text NOT NULL,
  CONSTRAINT sales_invoice_draft_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT sales_invoice_draft_request_key UNIQUE ("projectId", "requestId"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CONSTRAINT sales_invoice_draft_delivery_fk
    FOREIGN KEY ("workspaceId", "projectId", "deliveryId")
    REFERENCES "FinanceDelivery" ("workspaceId", "projectId", id)
    DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX sales_invoice_draft_directory_idx ON "SalesInvoiceDraft" ("projectId", status, "createdAt" DESC, id);

ALTER TABLE "SalesInvoiceDraft" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesInvoiceDraft" FORCE ROW LEVEL SECURITY;
CREATE POLICY sales_invoice_draft_scope ON "SalesInvoiceDraft"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

GRANT SELECT, INSERT ON "SalesInvoiceDraft" TO orbit_app;
GRANT UPDATE (version, status, snapshot, "updatedAt") ON "SalesInvoiceDraft" TO orbit_app;

COMMIT;
