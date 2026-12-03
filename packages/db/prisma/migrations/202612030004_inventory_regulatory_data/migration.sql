BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "InventoryWeeeRegistration" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "holderId" uuid NOT NULL,
  market text NOT NULL CHECK (market ~ '^[A-Z]{2}$'),
  system text NOT NULL CHECK (system IN ('de_ear','other')),
  "numberKey" text NOT NULL CHECK (length(btrim("numberKey")) BETWEEN 1 AND 100),
  UNIQUE ("workspaceId","projectId",id),
  UNIQUE ("projectId","holderId",market,system,"numberKey"),
  FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId","holderId") REFERENCES "FinanceCounterparty" ("projectId",id) DEFERRABLE INITIALLY DEFERRED,
  CHECK (system <> 'de_ear' OR (market = 'DE' AND "numberKey" ~ '^DE[0-9]{8}$'))
);
CREATE INDEX inventory_regulatory_registration_market_idx ON "InventoryWeeeRegistration" ("projectId",market);

CREATE TABLE "InventoryWeeeRegistrationRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "registrationId" uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  "evidenceAssignmentId" uuid,
  "evidenceAssetId" uuid,
  "evidenceVersionId" uuid,
  "recordedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "recordedBy" text NOT NULL,
  UNIQUE ("projectId","registrationId",revision),
  FOREIGN KEY ("workspaceId","projectId","registrationId") REFERENCES "InventoryWeeeRegistration" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","evidenceAssignmentId","evidenceAssetId") REFERENCES "InventoryMediaAssignment" ("workspaceId","projectId",id,"assetId") DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId","projectId","evidenceAssetId","evidenceVersionId") REFERENCES "InventoryMediaVersion" ("workspaceId","projectId","assetId",id) DEFERRABLE INITIALLY DEFERRED,
  CHECK (num_nonnulls("evidenceAssignmentId","evidenceAssetId","evidenceVersionId") IN (0,3))
);

CREATE TABLE "InventoryEnergyScheme" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "productGroup" text NOT NULL CHECK (length(btrim("productGroup")) BETWEEN 1 AND 120),
  scale text NOT NULL CHECK (length(btrim(scale)) BETWEEN 1 AND 100),
  "ruleVersion" text NOT NULL CHECK (length(btrim("ruleVersion")) BETWEEN 1 AND 100),
  classes text[] NOT NULL CHECK (cardinality(classes) BETWEEN 1 AND 32 AND array_position(classes,NULL) IS NULL),
  UNIQUE ("workspaceId","projectId",id),
  UNIQUE ("projectId","productGroup",scale,"ruleVersion"),
  FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE
);

CREATE TABLE "InventoryRegulatoryArticleRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "articleVersion" integer NOT NULL CHECK ("articleVersion" > 0),
  "energySchemeId" uuid,
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  "recordedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "recordedBy" text NOT NULL,
  UNIQUE ("workspaceId","projectId",id),
  UNIQUE ("projectId","articleId","articleVersion"),
  FOREIGN KEY ("workspaceId","projectId","articleId") REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","energySchemeId") REFERENCES "InventoryEnergyScheme" ("workspaceId","projectId",id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE "InventoryRegulatoryWeeeCoverage" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleRevisionId" uuid NOT NULL,
  "registrationId" uuid NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 0 AND 39),
  market text NOT NULL CHECK (market ~ '^[A-Z]{2}$'),
  "holderId" uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('producer','authorised_representative','importer','other')),
  brand text NOT NULL CHECK (length(btrim(brand)) BETWEEN 1 AND 120),
  equipment text NOT NULL CHECK (length(btrim(equipment)) BETWEEN 1 AND 160),
  PRIMARY KEY ("projectId","articleRevisionId",ordinal),
  FOREIGN KEY ("workspaceId","projectId","articleRevisionId") REFERENCES "InventoryRegulatoryArticleRevision" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","registrationId") REFERENCES "InventoryWeeeRegistration" ("workspaceId","projectId",id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("projectId","holderId") REFERENCES "FinanceCounterparty" ("projectId",id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX inventory_regulatory_weee_coverage_idx ON "InventoryRegulatoryWeeeCoverage" ("projectId","registrationId");

CREATE TABLE "InventoryRegulatoryTechnicalEvidence" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleRevisionId" uuid NOT NULL,
  "assignmentId" uuid NOT NULL,
  "assetId" uuid NOT NULL,
  "fileVersionId" uuid NOT NULL,
  PRIMARY KEY ("projectId","articleRevisionId","assignmentId","fileVersionId"),
  FOREIGN KEY ("workspaceId","projectId","articleRevisionId") REFERENCES "InventoryRegulatoryArticleRevision" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","assignmentId","assetId") REFERENCES "InventoryMediaAssignment" ("workspaceId","projectId",id,"assetId") DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId","projectId","assetId","fileVersionId") REFERENCES "InventoryMediaVersion" ("workspaceId","projectId","assetId",id) DEFERRABLE INITIALLY DEFERRED
);

DO $$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['InventoryWeeeRegistration','InventoryWeeeRegistrationRevision','InventoryEnergyScheme','InventoryRegulatoryArticleRevision','InventoryRegulatoryWeeeCoverage','InventoryRegulatoryTechnicalEvidence'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tab);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tab);
    EXECUTE format($policy$
      CREATE POLICY project_scope ON %I USING (
        "workspaceId" = nullif(current_setting('app.workspace_id', true),'')::uuid AND
        "projectId" = nullif(current_setting('app.project_id', true),'')::uuid
      ) WITH CHECK (
        "workspaceId" = nullif(current_setting('app.workspace_id', true),'')::uuid AND
        "projectId" = nullif(current_setting('app.project_id', true),'')::uuid
      )
    $policy$, tab);
  END LOOP;
END $$;
COMMIT;
