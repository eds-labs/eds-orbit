-- Existing tasks retain project visibility. Background jobs and generic exports
-- have no interactive reader context and therefore only see project tasks.
ALTER TABLE "WorkTask"
  ADD COLUMN visibility text NOT NULL DEFAULT 'project',
  ADD COLUMN "handedOffTaskId" uuid,
  ADD CONSTRAINT work_visibility CHECK (visibility IN ('project','personal','team')
    AND (visibility <> 'team' OR ("teamKey" IS NOT NULL AND "assigneeUserId" IS NOT NULL))
    AND ("handedOffTaskId" IS NULL OR visibility = 'personal')),
  ADD FOREIGN KEY ("projectId", "handedOffTaskId") REFERENCES "WorkTask" ("projectId", id);
CREATE POLICY work_audience ON "WorkTask" AS RESTRICTIVE FOR ALL USING (
  visibility = 'project' OR "createdBy" = nullif(current_setting('work.reader', true),'')
  OR (visibility = 'team' AND "teamKey" = ANY(string_to_array(current_setting('work.teams', true), ',')))
);

CREATE TABLE "CrmCompany" (
  id uuid PRIMARY KEY, "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL,
  "externalKey" text NOT NULL, name text NOT NULL, "counterpartyId" uuid NOT NULL,
  UNIQUE ("projectId", id), UNIQUE ("projectId", "externalKey"), UNIQUE ("projectId", "counterpartyId"),
  FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId","counterpartyId") REFERENCES "FinanceCounterparty" ("projectId",id)
);
CREATE TABLE "CrmContact" (
  id uuid PRIMARY KEY, "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL,
  "companyId" uuid NOT NULL, name text NOT NULL, email text NOT NULL,
  UNIQUE ("projectId","companyId",email),
  FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId","companyId") REFERENCES "CrmCompany" ("projectId",id) ON DELETE CASCADE
);
CREATE TABLE "ClientDocument" (
  id uuid PRIMARY KEY, "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL,
  "companyId" uuid NOT NULL, title text NOT NULL, "createdBy" text NOT NULL, UNIQUE ("projectId",id),
  FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId","companyId") REFERENCES "CrmCompany" ("projectId",id) ON DELETE CASCADE
);
CREATE TABLE "ClientDocumentVersion" (
  id uuid PRIMARY KEY, "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL, "documentId" uuid NOT NULL,
  number integer NOT NULL CHECK (number > 0), "fileId" uuid NOT NULL, released boolean NOT NULL DEFAULT false,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE ("projectId","fileId"), UNIQUE ("projectId","documentId",number),
  FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId","documentId") REFERENCES "ClientDocument" ("projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId","fileId") REFERENCES "File" ("projectId",id)
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['CrmCompany','CrmContact','ClientDocument','ClientDocumentVersion'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant ON %I USING (
      "workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid
      AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid)$p$, t);
  END LOOP;
END $$;
