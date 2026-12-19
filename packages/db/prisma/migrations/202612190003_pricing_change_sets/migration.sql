BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "PricingChangeSet" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  owner text NOT NULL CHECK (owner IN ('sales','purchasing')),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  fingerprint text NOT NULL CHECK (fingerprint COLLATE "C" ~ '^[0-9a-f]{64}$'),
  "actionId" uuid NOT NULL,
  selection jsonb NOT NULL,
  commands jsonb NOT NULL CHECK (jsonb_typeof(commands) = 'array' AND jsonb_array_length(commands) BETWEEN 1 AND 200),
  reviews jsonb NOT NULL CHECK (jsonb_typeof(reviews) = 'array' AND jsonb_array_length(reviews) = jsonb_array_length(commands)),
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  cursor int NOT NULL DEFAULT 0 CHECK (cursor BETWEEN 0 AND jsonb_array_length(commands)),
  phase text NOT NULL DEFAULT 'staged' CHECK (phase IN ('staged','paused','partial','blocked','completed')),
  results jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(results) = 'array'),
  runs jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(runs) = 'array'),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  UNIQUE ("projectId", owner, "requestId")
);

CREATE INDEX "PricingChangeSet_projectId_owner_createdAt_id_idx"
  ON "PricingChangeSet" ("projectId", owner, "createdAt" DESC, id DESC);

ALTER TABLE "PricingChangeSet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PricingChangeSet" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON "PricingChangeSet" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true),'')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true),'')::uuid
);
GRANT SELECT, INSERT ON "PricingChangeSet" TO orbit_app;
GRANT UPDATE (version, cursor, phase, results, runs) ON "PricingChangeSet" TO orbit_app;

COMMIT;
