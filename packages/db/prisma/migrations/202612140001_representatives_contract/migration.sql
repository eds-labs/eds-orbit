BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "RepresentativeAssignmentRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "customerId" uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  "representativeId" uuid,
  "ruleKey" text,
  "ruleVersion" integer,
  "effectiveAt" timestamptz(3) NOT NULL DEFAULT now(),
  "recordedBy" text NOT NULL,
  CONSTRAINT representative_assignment_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT representative_assignment_revision_key UNIQUE ("workspaceId", "projectId", "customerId", revision),
  CONSTRAINT representative_assignment_complete CHECK (
    ("representativeId" IS NULL AND "ruleKey" IS NULL AND "ruleVersion" IS NULL)
    OR ("representativeId" IS NOT NULL AND "representativeId" <> "customerId"
        AND "ruleKey" IS NOT NULL AND char_length(btrim("ruleKey")) > 0
        AND "ruleVersion" IS NOT NULL AND "ruleVersion" > 0)
  ),
  CONSTRAINT representative_assignment_project_fk FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CONSTRAINT representative_assignment_customer_fk FOREIGN KEY ("projectId", "customerId")
    REFERENCES "FinanceCounterparty" ("projectId", id),
  CONSTRAINT representative_assignment_partner_fk FOREIGN KEY ("projectId", "representativeId")
    REFERENCES "FinanceCounterparty" ("projectId", id)
);

CREATE INDEX representative_assignment_effective_idx
  ON "RepresentativeAssignmentRevision" ("workspaceId", "projectId", "customerId", "effectiveAt" DESC, revision DESC);

CREATE TABLE "RepresentativeEventReceipt" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "assignmentRevisionId" uuid NOT NULL,
  "sourceId" uuid NOT NULL,
  "originalSourceId" uuid,
  kind text NOT NULL CHECK (kind IN ('invoice_issued', 'payment_recorded', 'invoice_corrected')),
  "schemaVersion" integer NOT NULL CHECK ("schemaVersion" = 1),
  "releaseVersion" integer NOT NULL CHECK ("releaseVersion" > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT representative_event_original_source_check CHECK (
    (kind = 'invoice_issued' AND "originalSourceId" IS NULL)
    OR (kind IN ('payment_recorded', 'invoice_corrected') AND "originalSourceId" IS NOT NULL)
  ),
  CONSTRAINT representative_event_source_order_key UNIQUE ("workspaceId", "projectId", kind, "sourceId", "orderId"),
  CONSTRAINT representative_event_project_fk FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CONSTRAINT representative_event_order_fk FOREIGN KEY ("workspaceId", "projectId", "orderId")
    REFERENCES "FinanceSaleOrder" ("workspaceId", "projectId", id),
  CONSTRAINT representative_event_assignment_fk FOREIGN KEY ("workspaceId", "projectId", "assignmentRevisionId")
    REFERENCES "RepresentativeAssignmentRevision" ("workspaceId", "projectId", id)
);

CREATE INDEX representative_event_order_idx
  ON "RepresentativeEventReceipt" ("workspaceId", "projectId", "orderId");
CREATE INDEX representative_event_assignment_idx
  ON "RepresentativeEventReceipt" ("workspaceId", "projectId", "assignmentRevisionId");

DO $policies$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['RepresentativeAssignmentRevision', 'RepresentativeEventReceipt'] LOOP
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

GRANT SELECT, INSERT ON "RepresentativeAssignmentRevision", "RepresentativeEventReceipt" TO orbit_app;

COMMIT;
