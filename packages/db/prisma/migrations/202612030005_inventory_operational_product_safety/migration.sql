BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "InventorySafetyProfile" DROP CONSTRAINT "InventorySafetyProfile_rules_check";
ALTER TABLE "InventorySafetyProfile" ADD CONSTRAINT "InventorySafetyProfile_rules_check"
  CHECK (cardinality(rules) > 0 AND rules <@ ARRAY['identity','manufacturer','responsible','warning','ce','declaration','released_image','released_declaration','weee','battery','transport','energy','country_restrictions','recalls']::text[] AND array_position(rules,NULL) IS NULL);

ALTER TABLE "FinanceSaleOrder" ADD COLUMN destination jsonb CHECK (jsonb_typeof(destination) = 'object');
ALTER TABLE "FinanceDelivery" ADD COLUMN destination jsonb CHECK (jsonb_typeof(destination) = 'object');

CREATE TABLE "InventoryCountryRuleRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "ruleId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  revision int NOT NULL CHECK (revision > 0),
  mode text NOT NULL CHECK (mode IN ('unrestricted','deny','allow')),
  countries text[] NOT NULL,
  actions text[] NOT NULL,
  "startAt" timestamptz(3),
  "endAt" timestamptz(3),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  source text CHECK (length(btrim(source)) BETWEEN 1 AND 1000),
  deleted boolean NOT NULL DEFAULT false,
  "recordedBy" text NOT NULL,
  "recordedAt" timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE ("projectId","articleId","ruleId",revision),
  FOREIGN KEY ("workspaceId","projectId","articleId") REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE,
  CHECK ("startAt" < "endAt"),
  CHECK ((mode = 'unrestricted' AND cardinality(countries) = 0) OR
    (mode IN ('deny','allow') AND array_to_string(countries,',') ~ '^[A-Z]{2}(,[A-Z]{2})*$')),
  CHECK (cardinality(actions) > 0 AND actions <@ ARRAY['accept','order','reserve','pick','dispatch']::text[]),
  CHECK (array_position(countries,NULL) IS NULL AND array_position(actions,NULL) IS NULL)
);

CREATE TABLE "InventoryRecallRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "recallId" uuid NOT NULL,
  revision int NOT NULL CHECK (revision > 0),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 180),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  source text CHECK (length(btrim(source)) BETWEEN 1 AND 1000),
  "effectiveAt" timestamptz(3) NOT NULL,
  status text NOT NULL CHECK (status IN ('draft','open','closed')),
  hold boolean NOT NULL,
  "ownerId" text NOT NULL,
  "actionReason" text CHECK (length(btrim("actionReason")) BETWEEN 1 AND 1000),
  "recordedBy" text NOT NULL,
  "recordedAt" timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE ("projectId","recallId",revision),
  UNIQUE ("workspaceId","projectId",id),
  FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
  CHECK (status <> 'draft' OR NOT hold)
);

CREATE TABLE "InventoryRecallArticle" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "revisionId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  PRIMARY KEY ("projectId","revisionId","articleId"),
  FOREIGN KEY ("workspaceId","projectId","revisionId") REFERENCES "InventoryRecallRevision" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","articleId") REFERENCES "InventoryArticle" ("workspaceId","projectId",id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX inventory_recall_article_idx ON "InventoryRecallArticle" ("projectId","articleId","revisionId");

CREATE TABLE "InventoryProductOperationCheck" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "referenceKind" text NOT NULL,
  "referenceId" uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('accept','order','reserve','pick','dispatch','label','return_transport')),
  assessment jsonb NOT NULL CHECK (jsonb_typeof(assessment) = 'object'),
  "recordedBy" text NOT NULL,
  "evaluatedAt" timestamptz(3) NOT NULL,
  FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE
);
CREATE INDEX inventory_operation_check_reference_idx ON "InventoryProductOperationCheck" ("projectId","referenceKind","referenceId","evaluatedAt");

DO $$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['InventoryCountryRuleRevision','InventoryRecallRevision','InventoryRecallArticle','InventoryProductOperationCheck'] LOOP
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
