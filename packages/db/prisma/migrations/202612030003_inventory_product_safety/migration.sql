BEGIN;
SET LOCAL lock_timeout = '10s';

-- Bind explicit designations to the same canonical party and project.
ALTER TABLE "BusinessPartnerAddress" ADD CONSTRAINT inventory_safety_address_scope_key UNIQUE ("workspaceId","projectId","partnerId",id);
ALTER TABLE "BusinessPartnerContact" ADD CONSTRAINT inventory_safety_contact_scope_key UNIQUE ("workspaceId","projectId","partnerId",id);

CREATE TABLE "InventoryProductSafety" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  model text CHECK (length(btrim(model)) BETWEEN 1 AND 160),
  "partnerId" uuid,
  "addressId" uuid,
  "contactId" uuid,
  "responsibleRole" text CHECK ("responsibleRole" IN ('manufacturer','importer','authorised_representative','fulfilment_provider','other')),
  "responsibleReason" text CHECK (length(btrim("responsibleReason")) BETWEEN 1 AND 800),
  "responsibleFrom" date,
  "responsibleUntil" date,
  "warningState" text NOT NULL DEFAULT 'unknown' CHECK ("warningState" IN ('unknown','applicable','not_applicable')),
  "warningReason" text CHECK (length(btrim("warningReason")) BETWEEN 1 AND 800),
  "ceState" text NOT NULL DEFAULT 'unknown' CHECK ("ceState" IN ('unknown','applicable','not_applicable')),
  "ceReason" text CHECK (length(btrim("ceReason")) BETWEEN 1 AND 800),
  "ceMarking" text CHECK (length(btrim("ceMarking")) BETWEEN 1 AND 800),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedBy" text NOT NULL,
  PRIMARY KEY ("projectId","articleId"),
  CHECK (num_nonnulls("partnerId","addressId","contactId","responsibleRole","responsibleReason") IN (0,5)),
  CHECK ("partnerId" IS NOT NULL OR ("responsibleFrom" IS NULL AND "responsibleUntil" IS NULL)),
  CHECK ("responsibleFrom" <= "responsibleUntil"),
  CHECK ("warningState" <> 'not_applicable' OR "warningReason" IS NOT NULL),
  CHECK ("ceState" = 'unknown' OR "ceReason" IS NOT NULL),
  CHECK ("ceState" = 'applicable' OR "ceMarking" IS NULL),
  FOREIGN KEY ("workspaceId","projectId","articleId") REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","partnerId","addressId") REFERENCES "BusinessPartnerAddress" ("workspaceId","projectId","partnerId",id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId","projectId","partnerId","contactId") REFERENCES "BusinessPartnerContact" ("workspaceId","projectId","partnerId",id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX inventory_safety_party_idx ON "InventoryProductSafety" ("projectId","partnerId");

-- Retain past decisions independently of later edits to the canonical contacts.
CREATE TABLE "InventoryProductSafetyRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "articleVersion" int NOT NULL CHECK ("articleVersion" > 0),
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
  "recordedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "recordedBy" text NOT NULL,
  UNIQUE ("projectId","articleId","articleVersion"),
  FOREIGN KEY ("workspaceId","projectId","articleId") REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE
);

CREATE TABLE "InventorySafetyWarningRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  language text NOT NULL,
  revision int NOT NULL CHECK (revision > 0),
  status text NOT NULL CHECK (status IN ('draft','ready')),
  body jsonb CHECK (jsonb_typeof(body) = 'object'),
  "sourceRevisionId" uuid,
  source text CHECK (length(btrim(source)) BETWEEN 1 AND 800),
  "recordedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "recordedBy" text NOT NULL,
  UNIQUE ("workspaceId","projectId",id),
  UNIQUE ("projectId","articleId",language,revision),
  FOREIGN KEY ("workspaceId","projectId","articleId") REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","sourceRevisionId") REFERENCES "InventorySafetyWarningRevision" ("workspaceId","projectId",id) DEFERRABLE INITIALLY DEFERRED,
  CHECK ("sourceRevisionId" <> id)
);

CREATE TABLE "InventoryProductDeclaration" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "ownerArticleId" uuid NOT NULL,
  "assignmentId" uuid NOT NULL,
  "assetId" uuid NOT NULL,
  "fileVersionId" uuid NOT NULL,
  reference text NOT NULL CHECK (length(btrim(reference)) BETWEEN 1 AND 160),
  "reviewOn" date,
  "archivedAt" timestamptz(3),
  "archivedBy" text,
  "recordedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "recordedBy" text NOT NULL,
  UNIQUE ("workspaceId","projectId",id),
  FOREIGN KEY ("workspaceId","projectId","ownerArticleId") REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","assignmentId","assetId") REFERENCES "InventoryMediaAssignment" ("workspaceId","projectId",id,"assetId") DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId","projectId","assetId","fileVersionId") REFERENCES "InventoryMediaVersion" ("workspaceId","projectId","assetId",id) DEFERRABLE INITIALLY DEFERRED,
  CHECK (("archivedAt" IS NULL) = ("archivedBy" IS NULL))
);
CREATE UNIQUE INDEX inventory_declaration_current_key ON "InventoryProductDeclaration" ("projectId","ownerArticleId","assignmentId","fileVersionId") WHERE "archivedAt" IS NULL;
CREATE INDEX inventory_declaration_owner_idx ON "InventoryProductDeclaration" ("projectId","ownerArticleId");

CREATE TABLE "InventoryProductDeclarationArticle" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "declarationId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  PRIMARY KEY ("projectId","declarationId","articleId"),
  FOREIGN KEY ("workspaceId","projectId","declarationId") REFERENCES "InventoryProductDeclaration" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","articleId") REFERENCES "InventoryArticle" ("workspaceId","projectId",id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX inventory_declaration_coverage_idx ON "InventoryProductDeclarationArticle" ("projectId","articleId");

CREATE TABLE "InventorySafetyProfile" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  key text NOT NULL CHECK (key ~ '^[a-z0-9][a-z0-9_-]{0,47}$'),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 100),
  version int NOT NULL CHECK (version > 0),
  market text NOT NULL CHECK (market ~ '^[A-Z]{2}$'),
  language text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('internal','datasheet','external')),
  rules text[] NOT NULL CHECK (cardinality(rules) > 0 AND rules <@ ARRAY['identity','manufacturer','responsible','warning','ce','declaration','released_image','released_declaration']::text[] AND array_position(rules,NULL) IS NULL),
  "warningLanguages" text[] NOT NULL DEFAULT '{}',
  "requireGtin" boolean NOT NULL,
  "requireModel" boolean NOT NULL,
  "includeComponents" boolean NOT NULL,
  "recordedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "recordedBy" text NOT NULL,
  UNIQUE ("projectId",key,version),
  FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE
);

DO $$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['InventoryProductSafety','InventoryProductSafetyRevision','InventorySafetyWarningRevision','InventoryProductDeclaration','InventoryProductDeclarationArticle','InventorySafetyProfile'] LOOP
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
