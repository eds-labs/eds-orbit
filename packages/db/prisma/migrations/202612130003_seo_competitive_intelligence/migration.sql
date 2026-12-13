-- CreateTable
CREATE TABLE "SeoCompetitor" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "websiteId" UUID NOT NULL,
    "domain" TEXT NOT NULL,
    "name" TEXT,
    "country" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "evidence" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SeoCompetitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeoRankTracking" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "websiteId" UUID NOT NULL,
    "keywordId" UUID NOT NULL,
    "ownerId" TEXT NOT NULL,
    "terms" JSONB NOT NULL,
    "contextKey" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "nextRunAt" TIMESTAMPTZ(3),
    "quoteBinding" TEXT,
    "maxCostMicros" INTEGER,
    "lastErrorCode" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SeoRankTracking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeoRankObservation" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "websiteId" UUID NOT NULL,
    "trackingId" UUID NOT NULL,
    "researchId" UUID NOT NULL,
    "contextKey" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "observedAt" TIMESTAMPTZ(3) NOT NULL,
    "position" INTEGER,
    "previousPosition" INTEGER,
    "url" TEXT,
    "payload" JSONB NOT NULL,

    CONSTRAINT "SeoRankObservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeoContentPage" (
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "websiteId" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "language" TEXT,
    "pageType" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SeoContentPage_pkey" PRIMARY KEY ("workspaceId","projectId","websiteId","url")
);

-- CreateIndex
CREATE INDEX "SeoCompetitor_status_idx" ON "SeoCompetitor"("workspaceId", "projectId", "websiteId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SeoCompetitor_market_key" ON "SeoCompetitor"("workspaceId", "projectId", "websiteId", "domain", "country", "language");

-- CreateIndex
CREATE INDEX "SeoRankTracking_due_idx" ON "SeoRankTracking"("workspaceId", "projectId", "enabled", "nextRunAt");

-- CreateIndex
CREATE UNIQUE INDEX "SeoRankTracking_tenant_key" ON "SeoRankTracking"("workspaceId", "projectId", "websiteId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SeoRankTracking_context_key" ON "SeoRankTracking"("workspaceId", "projectId", "websiteId", "keywordId", "contextKey");

-- CreateIndex
CREATE INDEX "SeoRankObservation_context_idx" ON "SeoRankObservation"("workspaceId", "projectId", "websiteId", "trackingId", "contextKey", "observedAt");

-- CreateIndex
CREATE INDEX "SeoRankObservation_site_idx" ON "SeoRankObservation"("workspaceId", "projectId", "websiteId", "observedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SeoRankObservation_research_key" ON "SeoRankObservation"("workspaceId", "projectId", "websiteId", "researchId");

-- AddForeignKey
ALTER TABLE "SeoCompetitor" ADD CONSTRAINT "SeoCompetitor_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeoRankTracking" ADD CONSTRAINT "SeoRankTracking_keyword_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId", "keywordId") REFERENCES "SeoKeyword"("workspaceId", "projectId", "websiteId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeoRankObservation" ADD CONSTRAINT "SeoRankObservation_tracking_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId", "trackingId") REFERENCES "SeoRankTracking"("workspaceId", "projectId", "websiteId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeoContentPage" ADD CONSTRAINT "SeoContentPage_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;


DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['SeoCompetitor', 'SeoRankTracking', 'SeoRankObservation', 'SeoContentPage'] LOOP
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

ALTER TABLE "SeoCompetitor" ADD CHECK ("status" IN ('suggested','active','dismissed'));
ALTER TABLE "SeoRankTracking" ADD CHECK (
  ("enabled" = false OR ("quoteBinding" IS NOT NULL AND "nextRunAt" IS NOT NULL AND "maxCostMicros" > 0))
);
ALTER TABLE "SeoRankObservation" ADD CHECK (
  ("position" IS NULL OR "position" > 0) AND ("previousPosition" IS NULL OR "previousPosition" > 0)
);
