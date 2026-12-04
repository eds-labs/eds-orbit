BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "SalesTerritory" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  code text NOT NULL CHECK (code COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE ("workspaceId", "projectId", id),
  UNIQUE ("projectId", code),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

CREATE INDEX "SalesTerritory_projectId_name_id_idx" ON "SalesTerritory" ("projectId", name, id);

ALTER TABLE "SalesTerritory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesTerritory" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON "SalesTerritory" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);

ALTER TABLE "SalesCustomerProfile"
  ADD COLUMN "territoryId" uuid,
  ADD CONSTRAINT "SalesCustomerProfile_territory_fkey"
    FOREIGN KEY ("workspaceId", "projectId", "territoryId")
    REFERENCES "SalesTerritory" ("workspaceId", "projectId", id)
    DEFERRABLE INITIALLY DEFERRED;

GRANT SELECT, INSERT ON "SalesTerritory" TO orbit_app;
GRANT UPDATE (name, active, version) ON "SalesTerritory" TO orbit_app;
GRANT UPDATE ("territoryId") ON "SalesCustomerProfile" TO orbit_app;

COMMIT;
