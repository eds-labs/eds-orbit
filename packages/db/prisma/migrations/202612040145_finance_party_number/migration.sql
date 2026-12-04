BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "FinancePartyNumber" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "partnerId" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('debtor', 'creditor')),
  code text NOT NULL CHECK (code COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_.-]{0,39}$'),
  PRIMARY KEY ("projectId", "partnerId", kind),
  UNIQUE ("projectId", kind, code),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId", "partnerId") REFERENCES "FinanceCounterparty" ("projectId", id)
    DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE "FinancePartyNumberCounter" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('debtor', 'creditor')),
  "lastNumber" int NOT NULL CHECK ("lastNumber" > 0),
  PRIMARY KEY ("projectId", kind),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

ALTER TABLE "FinancePartyNumber" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinancePartyNumber" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON "FinancePartyNumber" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);
ALTER TABLE "FinancePartyNumberCounter" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinancePartyNumberCounter" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON "FinancePartyNumberCounter" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);

GRANT SELECT, INSERT ON "FinancePartyNumber", "FinancePartyNumberCounter" TO orbit_app;
GRANT UPDATE ("lastNumber") ON "FinancePartyNumberCounter" TO orbit_app;

COMMIT;
