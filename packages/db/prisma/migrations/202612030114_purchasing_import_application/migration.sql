BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "PurchasingImportApplication" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "supplierId" uuid NOT NULL,
  "batchId" uuid NOT NULL,
  "packageHash" text NOT NULL,
  "decisionId" uuid NOT NULL,
  decision text NOT NULL DEFAULT 'approve' CHECK (decision = 'approve'),
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  "appliedBy" text NOT NULL,
  "appliedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'array' AND jsonb_array_length(result) BETWEEN 1 AND 250),
  UNIQUE ("projectId","requestId"),
  UNIQUE ("projectId","batchId"),
  FOREIGN KEY ("workspaceId","projectId","supplierId","batchId","packageHash","decisionId",decision)
    REFERENCES "PurchasingImportDecision" ("workspaceId","projectId","supplierId","batchId","packageHash",id,decision)
    ON DELETE CASCADE
);

ALTER TABLE "PurchasingImportApplication" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PurchasingImportApplication" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "PurchasingImportApplication"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);

COMMIT;
