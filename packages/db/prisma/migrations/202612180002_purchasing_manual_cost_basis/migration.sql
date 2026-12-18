BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "PurchasingManualCostRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  currency text NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3,4}$'),
  "unitCode" text NOT NULL CHECK ("unitCode" COLLATE "C" ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  "baseUnitCode" text NOT NULL CHECK ("baseUnitCode" COLLATE "C" ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  numerator text NOT NULL CHECK (numerator COLLATE "C" ~ '^[1-9][0-9]{0,17}$'),
  denominator text NOT NULL CHECK (denominator COLLATE "C" ~ '^[1-9][0-9]{0,17}$'),
  "effectiveOn" date NOT NULL,
  "netMicros" bigint CHECK ("netMicros" BETWEEN 0 AND 999999999999999999),
  version int NOT NULL CHECK (version > 0),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[a-f0-9]{64}$'),
  "recordedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "recordedBy" text NOT NULL,
  CONSTRAINT purchasing_manual_cost_version_key UNIQUE ("projectId", "articleId", currency, version),
  CONSTRAINT purchasing_manual_cost_request_key UNIQUE ("projectId", "requestId"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX purchasing_manual_cost_effective_idx
  ON "PurchasingManualCostRevision" ("projectId", "articleId", currency, "effectiveOn", version);

ALTER TABLE "PurchasingManualCostRevision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PurchasingManualCostRevision" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON "PurchasingManualCostRevision" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);
GRANT SELECT, INSERT ON "PurchasingManualCostRevision" TO orbit_app;

COMMIT;
