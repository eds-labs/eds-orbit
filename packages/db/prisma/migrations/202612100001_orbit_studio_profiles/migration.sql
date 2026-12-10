BEGIN;

CREATE TABLE "StudioProfile" (
  "id" uuid NOT NULL PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "origin" text NOT NULL CHECK ("origin" IN ('project', 'organization')),
  "revision" integer NOT NULL CHECK ("revision" > 0),
  "draftRevision" integer CHECK ("draftRevision" > 0 AND "draftRevision" <= "revision"),
  "publishedRevision" integer CHECK ("publishedRevision" > 0 AND "publishedRevision" <= "revision"),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "archivedAt" timestamptz(3),
  CONSTRAINT "StudioProfile_scope_key" UNIQUE ("workspaceId", "projectId", "id"),
  CONSTRAINT "StudioProfile_project_fkey" FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "StudioProfile_project_status_idx"
  ON "StudioProfile" ("workspaceId", "projectId", "archivedAt");

CREATE TABLE "StudioProfileRevision" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "profileId" uuid NOT NULL,
  "revision" integer NOT NULL CHECK ("revision" > 0),
  "state" text NOT NULL CHECK ("state" IN ('draft', 'published')),
  "document" jsonb NOT NULL CHECK (
    jsonb_typeof("document") = 'object' AND octet_length("document"::text) <= 524288
  ),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("workspaceId", "projectId", "profileId", "revision"),
  CONSTRAINT "StudioProfileRevision_profile_fkey"
    FOREIGN KEY ("workspaceId", "projectId", "profileId")
    REFERENCES "StudioProfile" ("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE "StudioProfile"
  ADD CONSTRAINT "StudioProfile_draft_fkey"
    FOREIGN KEY ("workspaceId", "projectId", "id", "draftRevision")
    REFERENCES "StudioProfileRevision" ("workspaceId", "projectId", "profileId", "revision") DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT "StudioProfile_published_fkey"
    FOREIGN KEY ("workspaceId", "projectId", "id", "publishedRevision")
    REFERENCES "StudioProfileRevision" ("workspaceId", "projectId", "profileId", "revision") DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE "StudioProfileLayoutReference" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "profileId" uuid NOT NULL,
  "profileRevision" integer NOT NULL,
  "viewKey" text NOT NULL,
  "layoutId" uuid NOT NULL,
  "layoutRevision" integer NOT NULL,
  CONSTRAINT "StudioProfileLayoutReference_pkey"
    PRIMARY KEY ("workspaceId", "projectId", "profileId", "profileRevision", "viewKey"),
  CONSTRAINT "StudioProfileLayoutReference_profile_fkey"
    FOREIGN KEY ("workspaceId", "projectId", "profileId", "profileRevision")
    REFERENCES "StudioProfileRevision" ("workspaceId", "projectId", "profileId", "revision") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "StudioProfileLayoutReference_layout_fkey"
    FOREIGN KEY ("workspaceId", "projectId", "layoutId", "layoutRevision")
    REFERENCES "StudioLayoutRevision" ("workspaceId", "projectId", "layoutId", "revision") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "StudioProfileLayoutReference_layout_idx"
  ON "StudioProfileLayoutReference" ("workspaceId", "projectId", "layoutId", "layoutRevision");

CREATE TABLE "StudioOrganizationTemplate" (
  "id" uuid NOT NULL PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "name" text NOT NULL CHECK (char_length(btrim("name")) BETWEEN 1 AND 120),
  "document" jsonb NOT NULL CHECK (
    jsonb_typeof("document") = 'object' AND octet_length("document"::text) <= 524288
  ),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StudioOrganizationTemplate_workspace_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "StudioOrganizationTemplate_workspace_idx"
  ON "StudioOrganizationTemplate" ("workspaceId", "createdAt");

ALTER TABLE "StudioProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StudioProfile" FORCE ROW LEVEL SECURITY;
ALTER TABLE "StudioProfileRevision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StudioProfileRevision" FORCE ROW LEVEL SECURITY;
ALTER TABLE "StudioProfileLayoutReference" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StudioProfileLayoutReference" FORCE ROW LEVEL SECURITY;
ALTER TABLE "StudioOrganizationTemplate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StudioOrganizationTemplate" FORCE ROW LEVEL SECURITY;

CREATE POLICY studio_profile_project_scope ON "StudioProfile"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

CREATE POLICY studio_profile_revision_project_scope ON "StudioProfileRevision"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

CREATE POLICY studio_profile_reference_project_scope ON "StudioProfileLayoutReference"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM "StudioLayoutRevision" AS released
      JOIN "StudioLayout" AS series
        ON series."workspaceId" = released."workspaceId"
        AND series."projectId" = released."projectId"
        AND series."id" = released."layoutId"
      WHERE released."workspaceId" = "StudioProfileLayoutReference"."workspaceId"
        AND released."projectId" = "StudioProfileLayoutReference"."projectId"
        AND released."layoutId" = "StudioProfileLayoutReference"."layoutId"
        AND released."revision" = "StudioProfileLayoutReference"."layoutRevision"
        AND released."status" IN ('published', 'archived')
        AND series."viewKey" = "StudioProfileLayoutReference"."viewKey"
    )
  );

CREATE POLICY studio_organization_template_workspace_scope ON "StudioOrganizationTemplate"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid);

GRANT SELECT, INSERT ON "StudioProfile", "StudioProfileRevision", "StudioProfileLayoutReference", "StudioOrganizationTemplate" TO orbit_app;
GRANT UPDATE ("revision", "draftRevision", "publishedRevision", "updatedAt", "archivedAt") ON "StudioProfile" TO orbit_app;

COMMIT;
