BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "SalesCostWatch" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "listId" uuid NOT NULL,
  currency text NOT NULL CHECK (currency IN ('EUR','USD','GBP','CHF','USDC')),
  unit text NOT NULL CHECK (unit ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  version integer NOT NULL CHECK (version > 0),
  enabled boolean NOT NULL,
  configuration jsonb NOT NULL,
  "configuredBy" text NOT NULL,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 300),
  "configuredAt" timestamptz NOT NULL DEFAULT now(),
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" ~ '^[a-f0-9]{64}$'),
  baseline jsonb,
  "lastCheckedAt" timestamptz,
  "lastIssue" text,
  "nextCheckAt" timestamptz,
  CONSTRAINT sales_cost_watch_scope_key UNIQUE ("workspaceId","projectId",id),
  CONSTRAINT sales_cost_watch_target_key UNIQUE ("projectId","articleId","listId",currency,unit),
  CONSTRAINT sales_cost_watch_request_key UNIQUE ("projectId","requestId"),
  FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","articleId")
    REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","listId",currency)
    REFERENCES "SalesPriceList" ("workspaceId","projectId",id,currency) DEFERRABLE INITIALLY DEFERRED,
  CHECK (enabled = ("nextCheckAt" IS NOT NULL))
);
CREATE INDEX sales_cost_watch_schedule_idx ON "SalesCostWatch" ("projectId","nextCheckAt",id);

CREATE TABLE "SalesCostProposal" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "watchId" uuid NOT NULL,
  "watchVersion" integer NOT NULL CHECK ("watchVersion" > 0),
  "changeKey" text NOT NULL CHECK ("changeKey" ~ '^[a-f0-9]{64}$'),
  "snapshot" jsonb NOT NULL,
  "recordedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sales_cost_proposal_change_key UNIQUE ("projectId","watchId","changeKey"),
  FOREIGN KEY ("workspaceId","projectId","watchId")
    REFERENCES "SalesCostWatch" ("workspaceId","projectId",id) ON DELETE CASCADE
);
CREATE INDEX sales_cost_proposal_history_idx ON "SalesCostProposal" ("projectId","watchId","recordedAt" DESC,id);

ALTER TABLE "SalesCostWatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesCostWatch" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON "SalesCostWatch" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true),'')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true),'')::uuid
);
ALTER TABLE "SalesCostProposal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesCostProposal" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON "SalesCostProposal" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true),'')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true),'')::uuid
);
GRANT SELECT, INSERT ON "SalesCostWatch" TO orbit_app;
GRANT UPDATE (version, enabled, configuration, "configuredBy", reason,
  "configuredAt", "requestId", "requestHash", baseline, "lastCheckedAt", "lastIssue", "nextCheckAt")
  ON "SalesCostWatch" TO orbit_app;
GRANT SELECT, INSERT ON "SalesCostProposal" TO orbit_app;
COMMIT;
