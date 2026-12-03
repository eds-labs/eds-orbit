BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplierSource" ADD CONSTRAINT purchasing_source_supplier_scope_key
  UNIQUE ("workspaceId","projectId","supplierId",id);

CREATE TABLE "PurchasingImportBatch" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "supplierId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  "packageHash" text NOT NULL CHECK ("packageHash" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  "fileHash" text NOT NULL CHECK ("fileHash" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  mapping jsonb NOT NULL CHECK (jsonb_typeof(mapping) = 'object'),
  "preparedBy" text NOT NULL,
  "preparedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "rowCount" int NOT NULL CHECK ("rowCount" BETWEEN 1 AND 250),
  "unchangedCount" int NOT NULL CHECK ("unchangedCount" BETWEEN 0 AND 249),
  CHECK ("rowCount" + "unchangedCount" <= 250),
  UNIQUE ("projectId","requestId"),
  UNIQUE ("workspaceId","projectId","supplierId",id),
  UNIQUE ("workspaceId","projectId","supplierId",id,"packageHash"),
  FOREIGN KEY ("workspaceId","projectId","supplierId")
    REFERENCES "PurchasingSupplier" ("workspaceId","projectId",id) ON DELETE CASCADE
);

CREATE INDEX purchasing_import_batch_supplier_idx
  ON "PurchasingImportBatch" ("projectId","supplierId","preparedAt",id);

CREATE TABLE "PurchasingImportBatchRow" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "supplierId" uuid NOT NULL,
  "batchId" uuid NOT NULL,
  "row" int NOT NULL CHECK ("row" BETWEEN 2 AND 251),
  "sourceId" uuid NOT NULL,
  "expectedSourceVersion" int NOT NULL CHECK ("expectedSourceVersion" > 0),
  article jsonb NOT NULL CHECK (jsonb_typeof(article) = 'object'),
  previous jsonb CHECK (jsonb_typeof(previous) = 'object'),
  next jsonb NOT NULL CHECK (jsonb_typeof(next) = 'object'),
  PRIMARY KEY ("projectId","batchId","row"),
  UNIQUE ("projectId","batchId","sourceId"),
  FOREIGN KEY ("workspaceId","projectId","supplierId","batchId")
    REFERENCES "PurchasingImportBatch" ("workspaceId","projectId","supplierId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","supplierId","sourceId")
    REFERENCES "PurchasingSupplierSource" ("workspaceId","projectId","supplierId",id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE "PurchasingImportDecision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "supplierId" uuid NOT NULL,
  "batchId" uuid NOT NULL,
  "packageHash" text NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  decision text NOT NULL CHECK (decision IN ('approve', 'reject')),
  "decidedBy" text NOT NULL,
  "decidedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("projectId","requestId"),
  UNIQUE ("projectId","batchId"),
  CONSTRAINT purchasing_import_decision_approval_key UNIQUE ("workspaceId","projectId","supplierId","batchId","packageHash",id,decision),
  FOREIGN KEY ("workspaceId","projectId","supplierId","batchId","packageHash")
    REFERENCES "PurchasingImportBatch" ("workspaceId","projectId","supplierId",id,"packageHash") ON DELETE CASCADE
);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['PurchasingImportBatch', 'PurchasingImportBatchRow', 'PurchasingImportDecision']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY project_scope ON %I USING ("workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid) WITH CHECK ("workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid)',
      table_name
    );
  END LOOP;
END $$;

COMMIT;
