BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "ErpWorkflowDefinition" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  "draftConfig" jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  "activeVersionId" uuid,
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT erp_workflow_definition_scope_key UNIQUE ("workspaceId", "projectId", id),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);
CREATE INDEX erp_workflow_definition_project_idx
  ON "ErpWorkflowDefinition" ("projectId", "updatedAt" DESC, id);

CREATE TABLE "ErpWorkflowVersion" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "definitionId" uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  config jsonb NOT NULL,
  "actorId" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT erp_workflow_version_scope_key UNIQUE ("workspaceId", "projectId", "definitionId", id),
  CONSTRAINT erp_workflow_version_number_key UNIQUE ("projectId", "definitionId", version),
  FOREIGN KEY ("workspaceId", "projectId", "definitionId")
    REFERENCES "ErpWorkflowDefinition" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

-- The active pointer is only valid for a published version of this definition.
-- Deferred validation permits project teardown through the definition cascade.
ALTER TABLE "ErpWorkflowDefinition"
  ADD CONSTRAINT erp_workflow_definition_active_version_fk
  FOREIGN KEY ("workspaceId", "projectId", id, "activeVersionId")
  REFERENCES "ErpWorkflowVersion" ("workspaceId", "projectId", "definitionId", id)
  DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE "ErpWorkflowRun" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "definitionId" uuid NOT NULL,
  "versionId" uuid NOT NULL,
  "subjectKey" text NOT NULL,
  "startKey" text NOT NULL,
  trigger text NOT NULL CHECK (trigger IN (
    'manual','order_created','order_imported','order_released','order_ready',
    'package_packed','delivery_booked','shipment_confirmed'
  )),
  mode text NOT NULL CHECK (mode IN ('manual','event','batch')),
  state text NOT NULL CHECK (state IN (
    'queued','running','waiting','approval_required','reconcile_required','failed','succeeded','cancelled'
  )),
  refs jsonb NOT NULL,
  cursor integer NOT NULL DEFAULT 0 CHECK (cursor >= 0),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  "jobId" uuid,
  "actorId" text NOT NULL,
  "sourceEventId" uuid,
  "errorCode" text,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "finishedAt" timestamptz(3),
  CONSTRAINT erp_workflow_run_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT erp_workflow_run_start_key UNIQUE ("projectId", "startKey"),
  FOREIGN KEY ("workspaceId", "projectId", "definitionId", "versionId")
    REFERENCES "ErpWorkflowVersion" ("workspaceId", "projectId", "definitionId", id) ON DELETE CASCADE
);
CREATE INDEX erp_workflow_run_state_idx ON "ErpWorkflowRun" ("projectId", state, "updatedAt", id);
CREATE INDEX erp_workflow_run_subject_idx ON "ErpWorkflowRun" ("projectId", "subjectKey", "createdAt", id);

CREATE TABLE "ErpWorkflowStep" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "runId" uuid NOT NULL,
  "index" integer NOT NULL CHECK ("index" >= 0),
  state text NOT NULL CHECK (state IN (
    'pending','running','waiting','approval_required','reconcile_required','failed','succeeded','skipped'
  )),
  action text NOT NULL CHECK (action IN (
    'review_order','book_delivery','print_delivery','prepare_shipment','acquire_label',
    'print_label','draft_invoice','issue_invoice','email_invoice','push_tracking'
  )),
  "effectKey" uuid,
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  result jsonb,
  "errorCode" text,
  "approvalHash" text CHECK ("approvalHash" ~ '^[0-9a-f]{64}$'),
  "approvedBy" text,
  "approvedAt" timestamptz(3),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT erp_workflow_step_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT erp_workflow_step_order_key UNIQUE ("projectId", "runId", "index"),
  CHECK (("approvedBy" IS NULL) = ("approvedAt" IS NULL)),
  CHECK ("approvedBy" IS NULL OR "approvalHash" IS NOT NULL),
  FOREIGN KEY ("workspaceId", "projectId", "runId")
    REFERENCES "ErpWorkflowRun" ("workspaceId", "projectId", id) ON DELETE CASCADE
);
CREATE INDEX erp_workflow_step_effect_idx ON "ErpWorkflowStep" ("projectId", "effectKey");

CREATE TABLE "ErpWorkflowAttempt" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "stepId" uuid NOT NULL,
  number integer NOT NULL CHECK (number > 0),
  outcome text NOT NULL,
  "errorCode" text,
  result jsonb,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT erp_workflow_attempt_number_key UNIQUE ("projectId", "stepId", number),
  FOREIGN KEY ("workspaceId", "projectId", "stepId")
    REFERENCES "ErpWorkflowStep" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

CREATE TABLE "ErpWorkflowConflict" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "eventId" uuid NOT NULL,
  trigger text NOT NULL CHECK (trigger IN (
    'order_created','order_imported','order_released','order_ready',
    'package_packed','delivery_booked','shipment_confirmed'
  )),
  "subjectKey" text NOT NULL,
  "candidateVersionIds" uuid[] NOT NULL CHECK (cardinality("candidateVersionIds") >= 2),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT erp_workflow_conflict_event_key UNIQUE ("projectId", "eventId", "subjectKey"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);
CREATE INDEX erp_workflow_conflict_project_idx ON "ErpWorkflowConflict" ("projectId", "createdAt" DESC, id);

CREATE TABLE "ErpWorkflowReadiness" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  epoch integer NOT NULL DEFAULT 0 CHECK (epoch >= 0),
  ready boolean NOT NULL DEFAULT false,
  "snapshotKey" text,
  "nextCheckAt" timestamptz(3),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY ("projectId", "orderId"),
  FOREIGN KEY ("workspaceId", "projectId", "orderId")
    REFERENCES "FinanceSaleOrder" ("workspaceId", "projectId", id) ON DELETE CASCADE
);
CREATE INDEX erp_workflow_readiness_due_idx ON "ErpWorkflowReadiness" ("projectId", "nextCheckAt", "orderId");

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'ErpWorkflowDefinition', 'ErpWorkflowVersion', 'ErpWorkflowRun',
    'ErpWorkflowStep', 'ErpWorkflowAttempt', 'ErpWorkflowConflict',
    'ErpWorkflowReadiness'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format($policy$
      CREATE POLICY tenant ON %I USING (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      )
    $policy$, table_name);
  END LOOP;
END $$;

GRANT SELECT, INSERT ON "ErpWorkflowDefinition", "ErpWorkflowVersion", "ErpWorkflowRun",
  "ErpWorkflowStep", "ErpWorkflowAttempt", "ErpWorkflowConflict", "ErpWorkflowReadiness" TO orbit_app;
GRANT UPDATE (name, "draftConfig", version, "activeVersionId", "updatedAt") ON "ErpWorkflowDefinition" TO orbit_app;
GRANT UPDATE (state, refs, cursor, revision, "jobId", "errorCode", "updatedAt", "finishedAt") ON "ErpWorkflowRun" TO orbit_app;
GRANT UPDATE (state, "effectKey", attempt, result, "errorCode", "approvalHash", "approvedBy", "approvedAt", "updatedAt")
  ON "ErpWorkflowStep" TO orbit_app;
GRANT UPDATE (epoch, ready, "snapshotKey", "nextCheckAt", "updatedAt") ON "ErpWorkflowReadiness" TO orbit_app;

COMMIT;
