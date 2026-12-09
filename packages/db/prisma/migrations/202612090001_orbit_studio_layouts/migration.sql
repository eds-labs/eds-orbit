BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "StudioLayout" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "module" text NOT NULL,
  "entity" text NOT NULL,
  "viewKey" text NOT NULL,
  "revision" integer NOT NULL CHECK ("revision" > 0),
  CONSTRAINT "StudioLayout_workspaceId_projectId_viewKey_key" UNIQUE ("workspaceId", "projectId", "viewKey"),
  CONSTRAINT "StudioLayout_workspaceId_projectId_id_key" UNIQUE ("workspaceId", "projectId", "id"),
  CONSTRAINT "StudioLayout_project_fkey" FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE
);

CREATE TABLE "StudioLayoutRevision" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "layoutId" uuid NOT NULL,
  "revision" integer NOT NULL CHECK ("revision" > 0),
  "status" text NOT NULL CHECK ("status" IN ('draft', 'published', 'archived')),
  "name" text NOT NULL CHECK (char_length(btrim("name")) BETWEEN 1 AND 120),
  "schemaVersion" integer NOT NULL CHECK ("schemaVersion" > 0),
  "configuration" jsonb,
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedBy" text NOT NULL,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "publishedBy" text,
  "publishedAt" timestamptz(3),
  CONSTRAINT "StudioLayoutRevision_pkey" PRIMARY KEY ("workspaceId", "projectId", "layoutId", "revision"),
  CONSTRAINT "StudioLayoutRevision_layout_fkey" FOREIGN KEY ("workspaceId", "projectId", "layoutId")
    REFERENCES "StudioLayout" ("workspaceId", "projectId", "id") ON DELETE CASCADE,
  CONSTRAINT "StudioLayoutRevision_publication_check" CHECK (
    ("status" = 'draft' AND "publishedAt" IS NULL AND "publishedBy" IS NULL AND "configuration" IS NOT NULL)
    OR ("status" IN ('published', 'archived') AND "publishedAt" IS NOT NULL AND "publishedBy" IS NOT NULL)
  ),
  CONSTRAINT "StudioLayoutRevision_configuration_check" CHECK (
    "configuration" IS NULL OR (
      jsonb_typeof("configuration") = 'object' AND octet_length("configuration"::text) <= 131072
    )
  )
);
CREATE UNIQUE INDEX "StudioLayoutRevision_one_draft" ON "StudioLayoutRevision" ("workspaceId", "projectId", "layoutId") WHERE "status" = 'draft';
CREATE UNIQUE INDEX "StudioLayoutRevision_one_published" ON "StudioLayoutRevision" ("workspaceId", "projectId", "layoutId") WHERE "status" = 'published';

ALTER TABLE "StudioLayout" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StudioLayout" FORCE ROW LEVEL SECURITY;
ALTER TABLE "StudioLayoutRevision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StudioLayoutRevision" FORCE ROW LEVEL SECURITY;

CREATE POLICY studio_layout_scope ON "StudioLayout"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);

CREATE POLICY studio_revision_read ON "StudioLayoutRevision" FOR SELECT
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);
CREATE POLICY studio_revision_create ON "StudioLayoutRevision" FOR INSERT
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
     AND "status" IN ('draft', 'published'));
CREATE POLICY studio_revision_archive ON "StudioLayoutRevision" FOR UPDATE
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
     AND "status" = 'published')
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
     AND "status" = 'archived');
CREATE POLICY studio_revision_discard_draft ON "StudioLayoutRevision" FOR DELETE
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
     AND "status" = 'draft');

GRANT SELECT, INSERT ON "StudioLayout" TO orbit_app;
GRANT UPDATE ("revision") ON "StudioLayout" TO orbit_app;
GRANT SELECT, INSERT, DELETE ON "StudioLayoutRevision" TO orbit_app;
GRANT UPDATE ("status") ON "StudioLayoutRevision" TO orbit_app;

COMMIT;
