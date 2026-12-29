BEGIN;

ALTER TABLE "CommerceSyncSnapshot" ADD COLUMN paged boolean NOT NULL DEFAULT false;
ALTER TABLE "CommerceSyncSnapshot"
  ADD CONSTRAINT commerce_sync_snapshot_scope_key UNIQUE ("workspaceId", "projectId", id);

CREATE TABLE "CommerceSyncSnapshotEntry" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "snapshotId" uuid NOT NULL,
  "entryKey" text COLLATE "C" NOT NULL,
  payload jsonb NOT NULL,
  PRIMARY KEY ("workspaceId", "projectId", "snapshotId", "entryKey"),
  CONSTRAINT commerce_snapshot_entry_scope_fk FOREIGN KEY ("workspaceId", "projectId", "snapshotId")
    REFERENCES "CommerceSyncSnapshot" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

ALTER TABLE "CommerceSyncSnapshotEntry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CommerceSyncSnapshotEntry" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "CommerceSyncSnapshotEntry" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
) WITH CHECK (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);

GRANT SELECT, INSERT ON "CommerceSyncSnapshotEntry" TO orbit_app;

COMMIT;
