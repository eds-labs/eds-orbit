BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "ErpTransferRun" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "actorId" text NOT NULL,
  dataset text NOT NULL,
  "fileHash" text NOT NULL,
  fingerprint text NOT NULL,
  options jsonb NOT NULL,
  result jsonb,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" timestamptz(3) NOT NULL,
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

CREATE INDEX "ErpTransferRun_projectId_actorId_expiresAt_idx"
  ON "ErpTransferRun" ("projectId", "actorId", "expiresAt");

CREATE TABLE "ErpTransferTemplate" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "actorId" text NOT NULL,
  dataset text NOT NULL,
  name text NOT NULL,
  options jsonb NOT NULL,
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  UNIQUE ("projectId", "actorId", dataset, name)
);

CREATE TABLE "ErpTransferIdentity" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  dataset text NOT NULL,
  "sourceSystem" text NOT NULL,
  "sourceId" text NOT NULL,
  "recordId" uuid NOT NULL,
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  PRIMARY KEY ("projectId", dataset, "sourceSystem", "sourceId")
);

ALTER TABLE "ErpTransferRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ErpTransferRun" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON "ErpTransferRun" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true),'')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true),'')::uuid
);
GRANT SELECT, INSERT ON "ErpTransferRun" TO orbit_app;
GRANT UPDATE (result) ON "ErpTransferRun" TO orbit_app;

ALTER TABLE "ErpTransferTemplate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ErpTransferTemplate" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON "ErpTransferTemplate" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true),'')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true),'')::uuid
);
GRANT SELECT, INSERT ON "ErpTransferTemplate" TO orbit_app;
GRANT UPDATE (options) ON "ErpTransferTemplate" TO orbit_app;

ALTER TABLE "ErpTransferIdentity" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ErpTransferIdentity" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON "ErpTransferIdentity" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true),'')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true),'')::uuid
);
GRANT SELECT, INSERT ON "ErpTransferIdentity" TO orbit_app;

COMMIT;
