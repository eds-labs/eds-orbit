BEGIN;

CREATE TABLE "SalesProcessProfileRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  "defaultKind" text NOT NULL CHECK ("defaultKind" IN ('b2b', 'prepayment', 'service', 'direct_sale')),
  profiles jsonb NOT NULL CHECK (jsonb_typeof(profiles) = 'array' AND jsonb_array_length(profiles) = 4),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT sales_profile_project_version_key UNIQUE ("workspaceId", "projectId", version),
  CONSTRAINT sales_profile_revision_scope_key UNIQUE ("workspaceId", "projectId", id, version),
  CONSTRAINT sales_profile_project_fk FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

CREATE TABLE "SalesOrderProcessAssignment" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  sequence integer NOT NULL CHECK (sequence > 0),
  "revisionId" uuid,
  "configurationVersion" integer NOT NULL CHECK ("configurationVersion" >= 0),
  kind text NOT NULL CHECK (kind IN ('b2b', 'prepayment', 'service', 'direct_sale')),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  source text NOT NULL CHECK (source IN ('project_default', 'native_default', 'explicit')),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT sales_order_profile_revision_check CHECK (
    ("revisionId" IS NULL AND "configurationVersion" = 0)
    OR ("revisionId" IS NOT NULL AND "configurationVersion" > 0)
  ),
  CONSTRAINT sales_order_profile_sequence_key UNIQUE ("workspaceId", "projectId", "orderId", sequence),
  CONSTRAINT sales_order_profile_project_fk FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CONSTRAINT sales_order_profile_order_fk FOREIGN KEY ("workspaceId", "projectId", "orderId")
    REFERENCES "FinanceSaleOrder" ("workspaceId", "projectId", id),
  CONSTRAINT sales_order_profile_revision_fk FOREIGN KEY ("workspaceId", "projectId", "revisionId", "configurationVersion")
    REFERENCES "SalesProcessProfileRevision" ("workspaceId", "projectId", id, version)
);

DO $policies$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['SalesProcessProfileRevision', 'SalesOrderProcessAssignment'] LOOP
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

GRANT SELECT, INSERT ON "SalesProcessProfileRevision", "SalesOrderProcessAssignment" TO orbit_app;

COMMIT;
