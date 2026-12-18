BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "SalesPricingDraftRevision"
  ADD CONSTRAINT "sales_pricing_draft_revision_scoped_key"
  UNIQUE ("workspaceId", "projectId", "draftId", id);

CREATE TABLE "SalesPricingPublication" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  version int NOT NULL CHECK (version > 0),
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[a-f0-9]{64}$'),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  "recordedBy" text NOT NULL,
  "recordedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("workspaceId", "projectId", id, version),
  UNIQUE ("projectId", version),
  UNIQUE ("projectId", "requestId"),
  FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

CREATE TABLE "SalesPricingPublicationEntry" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "publicationId" uuid NOT NULL,
  "publicationVersion" int NOT NULL,
  "draftId" uuid NOT NULL,
  "revisionId" uuid NOT NULL,
  active boolean NOT NULL,
  PRIMARY KEY ("projectId", "draftId", "publicationVersion"),
  FOREIGN KEY ("workspaceId", "projectId", "publicationId", "publicationVersion")
    REFERENCES "SalesPricingPublication" ("workspaceId", "projectId", id, version) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "draftId", "revisionId")
    REFERENCES "SalesPricingDraftRevision" ("workspaceId", "projectId", "draftId", id)
    DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX "sales_pricing_publication_entry_history_idx"
  ON "SalesPricingPublicationEntry" ("projectId", "publicationId");
CREATE INDEX "sales_pricing_publication_entry_latest_idx"
  ON "SalesPricingPublicationEntry" ("projectId", "draftId", "publicationVersion" DESC);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['SalesPricingPublication', 'SalesPricingPublicationEntry'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY project_isolation ON %I USING ("workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid)',
      table_name
    );
  END LOOP;
END $$;

GRANT SELECT, INSERT ON "SalesPricingPublication", "SalesPricingPublicationEntry" TO orbit_app;

COMMIT;
