ALTER TABLE "SeoWebsiteProperty" ADD COLUMN "bindingId" UUID NOT NULL DEFAULT gen_random_uuid();

CREATE TABLE "SeoWebsiteIntelligence" (
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "websiteId" UUID NOT NULL,
  "settings" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "updatedBy" TEXT NOT NULL,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SeoWebsiteIntelligence_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite" ("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("workspaceId", "projectId", "websiteId")
);

CREATE TABLE "SeoIntelligenceRun" (
  "id" UUID NOT NULL PRIMARY KEY,
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "websiteId" UUID NOT NULL,
  "bindingId" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "options" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "progress" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "result" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "error" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMPTZ(3),
  CONSTRAINT "SeoIntelligenceRun_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite" ("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SeoIntelligenceRun_binding_key" UNIQUE ("bindingId", "key")
);

CREATE INDEX "SeoIntelligenceRun_history_idx" ON "SeoIntelligenceRun" ("workspaceId", "projectId", "websiteId", "bindingId", "kind", "createdAt");

CREATE TABLE "SeoPerformanceDaily" (
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "websiteId" UUID NOT NULL,
  "bindingId" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "day" TEXT NOT NULL,
  "clicks" DOUBLE PRECISION NOT NULL,
  "impressions" DOUBLE PRECISION NOT NULL,
  "position" DOUBLE PRECISION NOT NULL,
  "fetchedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "SeoPerformanceDaily_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite" ("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("workspaceId", "projectId", "websiteId", "bindingId", "day")
);

CREATE TABLE "SeoSnapshot" (
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "websiteId" UUID NOT NULL,
  "bindingId" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  "fetchedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "SeoSnapshot_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite" ("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("workspaceId", "projectId", "websiteId", "bindingId", "kind", "key")
);

CREATE INDEX "SeoSnapshot_retention_idx" ON "SeoSnapshot" ("workspaceId", "projectId", "websiteId", "fetchedAt");

CREATE TABLE "SeoRecommendation" (
  "id" UUID NOT NULL PRIMARY KEY,
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "websiteId" UUID NOT NULL,
  "bindingId" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "priority" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "url" TEXT,
  "evidence" JSONB NOT NULL,
  "source" TEXT NOT NULL,
  "ruleVersion" TEXT NOT NULL,
  "confidence" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "startDate" TEXT NOT NULL,
  "endDate" TEXT NOT NULL,
  "detectedAt" TIMESTAMPTZ(3) NOT NULL,
  "lastDetectedAt" TIMESTAMPTZ(3) NOT NULL,
  "containsKeyword" BOOLEAN NOT NULL DEFAULT false,
  "statusChangedAt" TIMESTAMPTZ(3),
  "taskId" UUID,
  CONSTRAINT "SeoRecommendation_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite" ("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SeoRecommendation_binding_key" UNIQUE ("bindingId", "key")
);

CREATE INDEX "SeoRecommendation_view_idx" ON "SeoRecommendation" ("workspaceId", "projectId", "websiteId", "bindingId", "status");

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'SeoWebsiteIntelligence', 'SeoIntelligenceRun', 'SeoPerformanceDaily',
    'SeoSnapshot', 'SeoRecommendation'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format($policy$
      CREATE POLICY project_scope ON %I USING (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      ) WITH CHECK (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      )
    $policy$, table_name);
  END LOOP;
END $$;
