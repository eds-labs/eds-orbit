BEGIN;

CREATE TABLE "SalesCustomerGroup" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  description text,
  active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1,
  UNIQUE ("workspaceId", "projectId", id),
  UNIQUE ("projectId", code),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

CREATE TABLE "SalesCustomerProfile" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "partnerId" uuid NOT NULL,
  number int NOT NULL CHECK (number > 0),
  "customerSince" date,
  "legalForm" text,
  industry text,
  website text,
  "registryNumber" text,
  "groupId" uuid,
  active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1,
  UNIQUE ("projectId", "partnerId"),
  UNIQUE ("projectId", number),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId", "partnerId") REFERENCES "FinanceCounterparty" ("projectId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "groupId") REFERENCES "SalesCustomerGroup" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX "SalesCustomerProfile_projectId_groupId_active_idx" ON "SalesCustomerProfile" ("projectId", "groupId", active);

CREATE TABLE "SalesCustomerNumber" (
  "projectId" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "lastNumber" int NOT NULL CHECK ("lastNumber" > 0),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['SalesCustomerProfile', 'SalesCustomerGroup', 'SalesCustomerNumber'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY project_isolation ON %I USING ("workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid)',
      name
    );
  END LOOP;
END $$;

COMMIT;
