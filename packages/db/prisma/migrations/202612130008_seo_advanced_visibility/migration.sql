BEGIN;

ALTER TABLE "SeoKeywordBudgetMonth" ADD COLUMN "geoSamples" INTEGER NOT NULL DEFAULT 0
  CHECK ("geoSamples" >= 0);

CREATE TABLE "SeoGeoPrompt" (
  "id" UUID PRIMARY KEY,
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "websiteId" UUID NOT NULL,
  "keywordClusterId" UUID,
  "question" TEXT NOT NULL,
  "groupName" TEXT NOT NULL,
  "platform" TEXT NOT NULL,
  "country" TEXT NOT NULL,
  "language" TEXT NOT NULL,
  "entities" JSONB NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "ownerId" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "SeoGeoPrompt_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId")
    REFERENCES "SeoWebsite" ("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SeoGeoPrompt_cluster_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId", "keywordClusterId")
    REFERENCES "SeoKeywordCluster" ("workspaceId", "projectId", "websiteId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "SeoGeoPrompt_tenant_key" ON "SeoGeoPrompt" ("workspaceId", "projectId", "websiteId", "id");
CREATE INDEX "SeoGeoPrompt_lookup_idx" ON "SeoGeoPrompt" ("workspaceId", "projectId", "websiteId", "active", "groupName", "id");
CREATE INDEX "SeoKeywordResearch_advanced_history_idx"
  ON "SeoKeywordResearch" ("workspaceId", "projectId", "websiteId", "capability", "createdAt")
  WHERE "capability" IN ('backlinkIntelligence', 'aiSearchVisibility');

ALTER TABLE "SeoGeoPrompt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SeoGeoPrompt" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "SeoGeoPrompt" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
) WITH CHECK (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);
COMMIT;
