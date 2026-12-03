BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "PurchasingStockPolicy" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "supplierId" uuid NOT NULL,
  "maxAgeMinutes" int NOT NULL CHECK ("maxAgeMinutes" BETWEEN 1 AND 10080),
  PRIMARY KEY ("projectId","supplierId"),
  FOREIGN KEY ("workspaceId","projectId","supplierId")
    REFERENCES "PurchasingSupplier" ("workspaceId","projectId",id) ON DELETE CASCADE
);

CREATE TABLE "PurchasingStockObservationBatch" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "supplierId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  "observedAt" timestamptz(3) NOT NULL,
  "recordedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "recordedBy" text NOT NULL,
  result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'array' AND jsonb_array_length(result) BETWEEN 1 AND 250),
  CHECK ("observedAt" <= "recordedAt"),
  UNIQUE ("projectId","requestId"),
  CONSTRAINT purchasing_stock_batch_time_key UNIQUE ("workspaceId","projectId","supplierId",id,"observedAt","recordedAt"),
  FOREIGN KEY ("workspaceId","projectId","supplierId")
    REFERENCES "PurchasingSupplier" ("workspaceId","projectId",id) ON DELETE CASCADE
);

CREATE TABLE "PurchasingStockObservation" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "supplierId" uuid NOT NULL,
  "sourceId" uuid NOT NULL,
  "batchId" uuid NOT NULL,
  "observedAt" timestamptz(3) NOT NULL,
  "recordedAt" timestamptz(3) NOT NULL,
  quantity numeric(18,6) NOT NULL CHECK (quantity >= 0),
  "unitCode" text NOT NULL,
  "baseUnitCode" text NOT NULL,
  numerator text NOT NULL CHECK (numerator COLLATE "C" ~ '^[1-9][0-9]{0,17}$'),
  denominator text NOT NULL CHECK (denominator COLLATE "C" ~ '^[1-9][0-9]{0,17}$'),
  CONSTRAINT purchasing_stock_source_time_key UNIQUE ("projectId","sourceId","observedAt"),
  FOREIGN KEY ("workspaceId","projectId","supplierId","batchId","observedAt","recordedAt")
    REFERENCES "PurchasingStockObservationBatch" ("workspaceId","projectId","supplierId",id,"observedAt","recordedAt") ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","supplierId","sourceId")
    REFERENCES "PurchasingSupplierSource" ("workspaceId","projectId","supplierId",id) DEFERRABLE INITIALLY DEFERRED
);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['PurchasingStockPolicy', 'PurchasingStockObservationBatch', 'PurchasingStockObservation']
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
