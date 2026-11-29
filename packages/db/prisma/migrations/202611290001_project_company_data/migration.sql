CREATE TABLE "ProjectCompanyData" (
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "encryptedProfile" TEXT,
  CONSTRAINT "ProjectCompanyData_pkey" PRIMARY KEY ("workspaceId", "projectId"),
  CONSTRAINT "ProjectCompanyData_version_check" CHECK ("version" > 0),
  CONSTRAINT "ProjectCompanyData_project_fkey" FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE "ProjectCompanyData" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProjectCompanyData" FORCE ROW LEVEL SECURITY;

CREATE POLICY project_scope ON "ProjectCompanyData" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
) WITH CHECK (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);
