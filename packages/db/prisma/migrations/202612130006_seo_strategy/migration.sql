BEGIN;

CREATE TABLE "SeoContentBrief" (
  "id" UUID NOT NULL,
  CONSTRAINT "SeoContentBrief_pkey" PRIMARY KEY ("id"),
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "websiteId" UUID NOT NULL,
  "identityKey" TEXT NOT NULL,
  "currentVersion" INTEGER NOT NULL DEFAULT 1,
  "planStatus" TEXT NOT NULL DEFAULT 'backlog',
  "plannedAt" TIMESTAMPTZ(3),
  "createdByUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);

CREATE TABLE "SeoContentBriefRevision" (
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "websiteId" UUID NOT NULL,
  "briefId" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "document" JSONB NOT NULL,
  "createdByUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SeoContentBriefRevision_pkey" PRIMARY KEY ("workspaceId", "projectId", "websiteId", "briefId", "version")
);

CREATE TABLE "SeoConversionGoalMapping" (
  "id" UUID NOT NULL,
  CONSTRAINT "SeoConversionGoalMapping_pkey" PRIMARY KEY ("id"),
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "websiteId" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "connectionId" UUID NOT NULL,
  "siteId" TEXT NOT NULL,
  "externalGoalId" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "entryUrl" TEXT,
  "createdBy" TEXT NOT NULL,
  "updatedBy" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  "archivedAt" TIMESTAMPTZ(3)
);

CREATE TABLE "SeoStrategyGoal" (
  "id" UUID NOT NULL,
  CONSTRAINT "SeoStrategyGoal_pkey" PRIMARY KEY ("id"),
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "websiteId" UUID,
  "keywordId" UUID,
  "clusterId" UUID,
  "marketKey" TEXT,
  "landingUrl" TEXT,
  "conversionMappingId" UUID,
  "title" TEXT NOT NULL,
  "scopeKind" TEXT NOT NULL,
  "metric" TEXT NOT NULL,
  "startDate" TEXT NOT NULL,
  "endDate" TEXT NOT NULL,
  "baseline" DOUBLE PRECISION NOT NULL,
  "target" DOUBLE PRECISION NOT NULL,
  "ownerUserId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'active',
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);

CREATE TABLE "SeoStrategyMeasure" (
  "id" UUID NOT NULL,
  CONSTRAINT "SeoStrategyMeasure_pkey" PRIMARY KEY ("id"),
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "websiteId" UUID NOT NULL,
  "keywordId" UUID,
  "recommendationId" UUID,
  "taskId" UUID,
  "landingUrl" TEXT,
  "title" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "description" TEXT,
  "expectedEffect" TEXT,
  "ownerUserId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'proposed',
  "implementedAt" TIMESTAMPTZ(3),
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);

CREATE TABLE "SeoStrategyMeasureEvent" (
  "id" UUID NOT NULL,
  CONSTRAINT "SeoStrategyMeasureEvent_pkey" PRIMARY KEY ("id"),
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "websiteId" UUID NOT NULL,
  "measureId" UUID NOT NULL,
  "eventKey" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "evidence" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "SeoStrategyAutomation" (
  "id" UUID NOT NULL,
  CONSTRAINT "SeoStrategyAutomation_pkey" PRIMARY KEY ("id"),
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "websiteId" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "ownerUserId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL,
  "notification" BOOLEAN NOT NULL,
  "intervalHours" INTEGER NOT NULL,
  "minimumImpact" DOUBLE PRECISION NOT NULL,
  "nextRunAt" TIMESTAMPTZ(3),
  "lastFingerprint" TEXT,
  "lastError" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);

CREATE TABLE "SeoStrategyReport" (
  "id" UUID NOT NULL,
  CONSTRAINT "SeoStrategyReport_pkey" PRIMARY KEY ("id"),
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "websiteId" UUID NOT NULL,
  "automationId" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "slotAt" TIMESTAMPTZ(3) NOT NULL,
  "generatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "quality" TEXT NOT NULL,
  "evidence" JSONB NOT NULL
);

CREATE UNIQUE INDEX "SeoContentBrief_tenant_key" ON "SeoContentBrief" ("workspaceId", "projectId", "websiteId", "id");
CREATE UNIQUE INDEX "SeoContentBrief_identity_key" ON "SeoContentBrief" ("workspaceId", "projectId", "websiteId", "identityKey");
CREATE INDEX "SeoContentBrief_plan_idx" ON "SeoContentBrief" ("workspaceId", "projectId", "websiteId", "planStatus", "plannedAt");
CREATE UNIQUE INDEX "SeoConversionGoalMapping_identity_key" ON "SeoConversionGoalMapping" ("workspaceId", "projectId", "websiteId", "provider", "connectionId", "siteId", "externalGoalId");
CREATE INDEX "SeoConversionGoalMapping_active_idx" ON "SeoConversionGoalMapping" ("workspaceId", "projectId", "websiteId", "archivedAt");
CREATE INDEX "SeoStrategyGoal_scope_idx" ON "SeoStrategyGoal" ("workspaceId", "projectId", "websiteId", "status");
CREATE UNIQUE INDEX "SeoStrategyMeasure_tenant_key" ON "SeoStrategyMeasure" ("workspaceId", "projectId", "websiteId", "id");
CREATE UNIQUE INDEX "SeoStrategyMeasure_recommendation_key" ON "SeoStrategyMeasure" ("workspaceId", "projectId", "websiteId", "recommendationId");
CREATE INDEX "SeoStrategyMeasure_scope_idx" ON "SeoStrategyMeasure" ("workspaceId", "projectId", "websiteId", "status");
CREATE UNIQUE INDEX "SeoStrategyMeasureEvent_event_key" ON "SeoStrategyMeasureEvent" ("workspaceId", "projectId", "websiteId", "measureId", "eventKey");
CREATE INDEX "SeoStrategyMeasureEvent_history_idx" ON "SeoStrategyMeasureEvent" ("workspaceId", "projectId", "websiteId", "measureId", "createdAt");
CREATE UNIQUE INDEX "SeoStrategyAutomation_tenant_key" ON "SeoStrategyAutomation" ("workspaceId", "projectId", "websiteId", "id");
CREATE UNIQUE INDEX "SeoStrategyAutomation_kind_key" ON "SeoStrategyAutomation" ("workspaceId", "projectId", "websiteId", "kind");
CREATE INDEX "SeoStrategyAutomation_due_idx" ON "SeoStrategyAutomation" ("workspaceId", "projectId", "enabled", "nextRunAt");
CREATE UNIQUE INDEX "SeoStrategyReport_slot_key" ON "SeoStrategyReport" ("workspaceId", "projectId", "websiteId", "automationId", "slotAt");
CREATE INDEX "SeoStrategyReport_history_idx" ON "SeoStrategyReport" ("workspaceId", "projectId", "websiteId", "generatedAt");

ALTER TABLE "SeoContentBrief" ADD CONSTRAINT "SeoContentBrief_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite" ("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SeoContentBriefRevision" ADD CONSTRAINT "SeoContentBriefRevision_brief_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId", "briefId") REFERENCES "SeoContentBrief" ("workspaceId", "projectId", "websiteId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SeoConversionGoalMapping" ADD CONSTRAINT "SeoConversionGoalMapping_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite" ("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SeoStrategyGoal" ADD CONSTRAINT "SeoStrategyGoal_project_fkey" FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SeoStrategyGoal" ADD CONSTRAINT "SeoStrategyGoal_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite" ("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SeoStrategyMeasure" ADD CONSTRAINT "SeoStrategyMeasure_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite" ("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SeoStrategyMeasureEvent" ADD CONSTRAINT "SeoStrategyMeasureEvent_measure_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId", "measureId") REFERENCES "SeoStrategyMeasure" ("workspaceId", "projectId", "websiteId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SeoStrategyAutomation" ADD CONSTRAINT "SeoStrategyAutomation_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite" ("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SeoStrategyReport" ADD CONSTRAINT "SeoStrategyReport_automation_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId", "automationId") REFERENCES "SeoStrategyAutomation" ("workspaceId", "projectId", "websiteId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'SeoContentBrief', 'SeoContentBriefRevision', 'SeoConversionGoalMapping',
    'SeoStrategyGoal', 'SeoStrategyMeasure', 'SeoStrategyMeasureEvent',
    'SeoStrategyAutomation', 'SeoStrategyReport'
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

ALTER TABLE "SeoContentBrief" ADD CHECK ("currentVersion" > 0);
ALTER TABLE "SeoContentBriefRevision" ADD CHECK ("version" > 0);
ALTER TABLE "SeoStrategyGoal" ADD CHECK (
  ("scopeKind" = 'project') = ("websiteId" IS NULL)
  AND "status" IN ('active', 'archived')
  AND "startDate" <= "endDate"
);
ALTER TABLE "SeoStrategyMeasure" ADD CHECK (
  "status" IN ('proposed', 'planned', 'in_progress', 'implemented', 'evaluated')
  AND ("status" IN ('implemented', 'evaluated')) = ("implementedAt" IS NOT NULL)
);
ALTER TABLE "SeoStrategyAutomation" ADD CHECK (
  "intervalHours" BETWEEN 1 AND 2160 AND "minimumImpact" >= 0
  AND "enabled" = ("nextRunAt" IS NOT NULL)
);

COMMIT;
