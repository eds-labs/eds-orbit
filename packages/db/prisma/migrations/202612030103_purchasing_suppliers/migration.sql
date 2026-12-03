BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "PurchasingSupplierNumber" (
  "projectId" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "lastNumber" int NOT NULL CHECK ("lastNumber" > 0),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE
);

CREATE TABLE "PurchasingSupplierGroup" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "code" text NOT NULL CHECK ("code" COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  "name" text NOT NULL CHECK (length(btrim("name")) BETWEEN 1 AND 160),
  "active" boolean NOT NULL DEFAULT true,
  "version" int NOT NULL DEFAULT 1 CHECK ("version" > 0),
  UNIQUE ("workspaceId", "projectId", "id"),
  UNIQUE ("projectId", "code"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE
);

CREATE TABLE "PurchasingSupplier" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "partnerId" uuid NOT NULL,
  "number" int NOT NULL CHECK ("number" > 0),
  "ownCustomerNumber" text CHECK (length(btrim("ownCustomerNumber")) BETWEEN 1 AND 80),
  "groupId" uuid,
  "active" boolean NOT NULL DEFAULT true,
  "version" int NOT NULL DEFAULT 1 CHECK ("version" > 0),
  UNIQUE ("workspaceId", "projectId", "id"),
  UNIQUE ("projectId", "partnerId"),
  UNIQUE ("projectId", "number"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  FOREIGN KEY ("projectId", "partnerId") REFERENCES "FinanceCounterparty" ("projectId", "id"),
  FOREIGN KEY ("workspaceId", "projectId", "groupId") REFERENCES "PurchasingSupplierGroup" ("workspaceId", "projectId", "id")
);
CREATE INDEX "PurchasingSupplier_projectId_groupId_active_idx"
  ON "PurchasingSupplier" ("projectId", "groupId", "active");

DO $$
DECLARE
  relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['PurchasingSupplierNumber', 'PurchasingSupplierGroup', 'PurchasingSupplier'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', relation_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', relation_name);
    EXECUTE format($policy$
      CREATE POLICY project_scope ON %I
      USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
         AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
      WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
         AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
    $policy$, relation_name);
  END LOOP;
END $$;
COMMIT;
