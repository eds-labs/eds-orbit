-- Additive organization licensing control plane. No business records are rewritten.
CREATE TABLE "OrganizationModule" (
  "workspaceId" UUID NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "moduleId" TEXT NOT NULL CHECK ("moduleId" ~ '^[a-z][a-z0-9_-]{1,30}$'),
  "enabled" BOOLEAN NOT NULL,
  "changedBy" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("workspaceId", "moduleId")
);
CREATE TABLE "OrganizationEntitlement" (
  "workspaceId" UUID PRIMARY KEY REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "revision" INTEGER NOT NULL CHECK ("revision" > 0),
  "evidence" JSONB NOT NULL,
  "revokedAt" TIMESTAMPTZ(3),
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "OrganizationModule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrganizationModule" FORCE ROW LEVEL SECURITY;
ALTER TABLE "OrganizationEntitlement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrganizationEntitlement" FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON "OrganizationModule"
 USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid)
 WITH CHECK ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid);
CREATE POLICY workspace_scope ON "OrganizationEntitlement"
 USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid)
 WITH CHECK ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid);
CREATE POLICY auth_control ON "OrganizationModule" TO orbit_auth USING(true) WITH CHECK(true);
CREATE POLICY auth_control ON "OrganizationEntitlement" TO orbit_auth USING(true) WITH CHECK(true);
-- Only broaden module-key grammar; existing rows and role checks are preserved.
ALTER TABLE "ProjectModule" DROP CONSTRAINT "ProjectModule_moduleId_check";
ALTER TABLE "ProjectModule" ADD CONSTRAINT "ProjectModule_moduleId_check" CHECK ("moduleId" ~ '^[a-z][a-z0-9_-]{1,30}$');
ALTER TABLE "ProjectMemberModuleRole" DROP CONSTRAINT "ProjectMemberModuleRole_moduleId_check";
ALTER TABLE "ProjectMemberModuleRole" ADD CONSTRAINT "ProjectMemberModuleRole_moduleId_check" CHECK ("moduleId" ~ '^[a-z][a-z0-9_-]{1,30}$');
-- Temporary migrator-only policies permit a bounded snapshot under FORCE RLS.
-- Policies are removed in the same migration. No app/auth authority is broadened.
CREATE POLICY modular_migration ON "ProjectModule" TO orbit_migrator USING(true) WITH CHECK(true);
CREATE POLICY modular_migration ON "ProjectMemberModuleRole" TO orbit_migrator USING(true) WITH CHECK(true);
INSERT INTO "ProjectModule" ("id","workspaceId","projectId","moduleId","enabled","moduleVersion","changedBy","settings")
SELECT gen_random_uuid(), source."workspaceId",source."projectId",split.target,source.enabled,'1.0.0','modular-v2-migration',jsonb_build_object('activationInheritedFrom',split.source)
FROM "ProjectModule" source JOIN (VALUES ('finance','crm'),('finance','sales'),('finance','inventory'),('finance','logistics'),('finance','contracts'),('finance','customer-portal'),('work','hr'),('work','assets'),('work','quality'),('work','collaboration')) AS split(source,target) ON source."moduleId"=split.source
ON CONFLICT ("workspaceId","projectId","moduleId") DO NOTHING;
INSERT INTO "ProjectMemberModuleRole" ("workspaceId","projectId","userId","moduleId",role,"changedBy")
SELECT source."workspaceId",source."projectId",source."userId",split.target,source.role,'modular-v2-migration'
FROM "ProjectMemberModuleRole" source JOIN (VALUES ('finance','crm'),('finance','sales'),('finance','inventory'),('finance','logistics'),('finance','contracts'),('finance','customer-portal'),('work','hr'),('work','assets'),('work','quality'),('work','collaboration')) AS split(source,target) ON source."moduleId"=split.source
ON CONFLICT ("projectId","userId","moduleId") DO NOTHING;
DROP POLICY modular_migration ON "ProjectModule";
DROP POLICY modular_migration ON "ProjectMemberModuleRole";
