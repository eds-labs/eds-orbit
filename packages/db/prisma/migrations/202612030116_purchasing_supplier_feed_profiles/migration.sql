BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "PurchasingSupplierFeedProfile" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "supplierId" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('stock','price')),
  "fileId" uuid NOT NULL,
  version int NOT NULL CHECK (version > 0),
  enabled boolean NOT NULL,
  "intervalMinutes" int NOT NULL CHECK ("intervalMinutes" BETWEEN 1 AND 10080),
  config jsonb NOT NULL CHECK (jsonb_typeof(config) = 'object'),
  "configuredBy" text NOT NULL,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "nextFetchAt" timestamptz(3),
  UNIQUE ("projectId","supplierId",kind),
  FOREIGN KEY ("workspaceId","projectId","supplierId")
    REFERENCES "PurchasingSupplier" ("workspaceId","projectId",id) ON DELETE CASCADE
);

CREATE INDEX purchasing_supplier_feed_due_idx
  ON "PurchasingSupplierFeedProfile" ("projectId",enabled,"nextFetchAt",id);

ALTER TABLE "PurchasingSupplierFeedProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PurchasingSupplierFeedProfile" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "PurchasingSupplierFeedProfile"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);

COMMIT;
