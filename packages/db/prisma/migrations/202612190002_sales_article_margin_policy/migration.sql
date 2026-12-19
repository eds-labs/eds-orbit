BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "SalesArticleMarginRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  currency text NOT NULL CHECK (currency IN ('EUR','USD','GBP','CHF','USDC')),
  version integer NOT NULL CHECK (version > 0),
  mode text NOT NULL CHECK (mode IN ('off','warn','block')),
  "minimumMarginBasisPoints" integer NOT NULL CHECK ("minimumMarginBasisPoints" BETWEEN 0 AND 9999),
  "costBasis" text NOT NULL CHECK ("costBasis" IN ('preferred','cheapest','lastActual','weightedAverage','manual')),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL,
  "recordedBy" text NOT NULL,
  "recordedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sales_article_margin_revision_version_key UNIQUE ("projectId","articleId",currency,version),
  UNIQUE ("projectId","requestId"),
  FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","articleId") REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE
);

ALTER TABLE "SalesArticleMarginRevision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesArticleMarginRevision" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON "SalesArticleMarginRevision" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true),'')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true),'')::uuid
);
GRANT SELECT, INSERT ON "SalesArticleMarginRevision" TO orbit_app;

COMMIT;
