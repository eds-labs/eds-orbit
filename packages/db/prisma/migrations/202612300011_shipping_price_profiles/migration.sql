BEGIN;

CREATE TABLE "LogisticsShippingProfile" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  code text NOT NULL CHECK (code COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  purpose text NOT NULL CHECK (purpose IN ('customer', 'internal')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  draft jsonb NOT NULL CHECK (jsonb_typeof(draft) = 'object'),
  UNIQUE ("workspaceId", "projectId", id),
  UNIQUE ("workspaceId", "projectId", id, purpose),
  UNIQUE ("workspaceId", "projectId", code),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

CREATE TABLE "LogisticsShippingProfileRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "profileId" uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  "validFrom" timestamptz(3) NOT NULL,
  "validUntil" timestamptz(3),
  name text NOT NULL,
  basis text NOT NULL CHECK (basis IN ('net', 'gross')),
  enabled boolean NOT NULL,
  zones jsonb NOT NULL CHECK (jsonb_typeof(zones) = 'array'),
  "evaluatorVersion" integer NOT NULL DEFAULT 1 CHECK ("evaluatorVersion" > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" text NOT NULL,
  CHECK ("validUntil" IS NULL OR "validFrom" < "validUntil"),
  CONSTRAINT logistics_shipping_profile_revision_scope_key UNIQUE ("workspaceId", "projectId", "profileId", id),
  CONSTRAINT logistics_shipping_profile_revision_version_key UNIQUE ("workspaceId", "projectId", "profileId", version),
  CONSTRAINT logistics_shipping_profile_revision_effective_key UNIQUE ("workspaceId", "projectId", "profileId", "validFrom"),
  FOREIGN KEY ("workspaceId", "projectId", "profileId")
    REFERENCES "LogisticsShippingProfile" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

CREATE TABLE "LogisticsShippingProfileBinding" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "methodId" uuid NOT NULL,
  "channelId" uuid,
  "profileId" uuid NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('customer', 'internal')),
  CONSTRAINT logistics_shipping_profile_binding_key UNIQUE NULLS NOT DISTINCT
    ("workspaceId", "projectId", "methodId", purpose, "channelId"),
  FOREIGN KEY ("workspaceId", "projectId", "methodId")
    REFERENCES "LogisticsShippingMethod" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "profileId", purpose)
    REFERENCES "LogisticsShippingProfile" ("workspaceId", "projectId", id, purpose) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "channelId")
    REFERENCES "CommerceChannel" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

ALTER TABLE "LogisticsShippingRuleRevision"
  ALTER COLUMN "methodId" DROP NOT NULL,
  ADD COLUMN "profileId" uuid,
  ADD COLUMN "profileRevisionId" uuid,
  ADD CONSTRAINT logistics_shipping_rule_owner_check CHECK (
    ("methodId" IS NOT NULL AND "profileId" IS NULL AND "profileRevisionId" IS NULL)
    OR ("methodId" IS NULL AND "profileId" IS NOT NULL AND "profileRevisionId" IS NOT NULL)
  ),
  ADD CONSTRAINT logistics_shipping_rule_profile_fk
    FOREIGN KEY ("workspaceId", "projectId", "profileId", "profileRevisionId")
    REFERENCES "LogisticsShippingProfileRevision" ("workspaceId", "projectId", "profileId", id) ON DELETE CASCADE;
CREATE INDEX logistics_shipping_rule_profile_idx
  ON "LogisticsShippingRuleRevision" ("workspaceId", "projectId", "profileId", "profileRevisionId");

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'LogisticsShippingProfile', 'LogisticsShippingProfileRevision', 'LogisticsShippingProfileBinding'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY logistics_shipping_profile_scope ON %I USING (
        "workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid
        AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid
      )', table_name
    );
  END LOOP;
END $$;

GRANT SELECT, INSERT ON "LogisticsShippingProfile", "LogisticsShippingProfileRevision", "LogisticsShippingProfileBinding" TO orbit_app;
GRANT UPDATE (draft, version) ON "LogisticsShippingProfile" TO orbit_app;
GRANT UPDATE ("profileId") ON "LogisticsShippingProfileBinding" TO orbit_app;
GRANT DELETE ON "LogisticsShippingProfileBinding" TO orbit_app;

COMMIT;
