-- CreateTable
CREATE TABLE "SeoKeywordCluster" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "websiteId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "parentId" UUID,

    CONSTRAINT "SeoKeywordCluster_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeoKeyword" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "websiteId" UUID NOT NULL,
    "keyword" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "market" TEXT,
    "stage" TEXT NOT NULL,
    "clusterId" UUID,
    "landingPages" JSONB NOT NULL,
    "intent" TEXT,
    "businessRelevance" INTEGER,
    "priority" INTEGER,
    "targetPosition" INTEGER,
    "opportunityScore" INTEGER,
    "status" TEXT NOT NULL,
    "tags" TEXT[],
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SeoKeyword_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeoKeywordMeasurement" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "websiteId" UUID NOT NULL,
    "keywordId" UUID NOT NULL,
    "researchId" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "capability" TEXT NOT NULL,
    "searchVolume" INTEGER,
    "cpcUsd" DOUBLE PRECISION,
    "adsCompetition" DOUBLE PRECISION,
    "organicDifficulty" DOUBLE PRECISION,
    "observedAt" TIMESTAMPTZ(3) NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "SeoKeywordMeasurement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeoKeywordFavorite" (
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "websiteId" UUID NOT NULL,
    "keywordId" UUID NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "SeoKeywordFavorite_pkey" PRIMARY KEY ("workspaceId","projectId","websiteId","userId","keywordId")
);

-- CreateTable
CREATE TABLE "SeoKeywordResearch" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "websiteId" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "capability" TEXT NOT NULL,
    "pricingVersion" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "connectionId" UUID,
    "credentialVersion" INTEGER,
    "requestHash" TEXT NOT NULL,
    "idempotencyKey" UUID,
    "input" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "estimatedCostMicros" INTEGER NOT NULL,
    "actualCostMicros" INTEGER,
    "budgetMonth" TEXT,
    "result" JSONB,
    "errorCode" TEXT,
    "providerTaskId" TEXT,
    "observedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "SeoKeywordResearch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeoKeywordBudget" (
    "workspaceId" UUID NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "projectId" UUID,
    "websiteId" UUID,
    "limitMicros" BIGINT NOT NULL,

    CONSTRAINT "SeoKeywordBudget_pkey" PRIMARY KEY ("workspaceId","scopeKey")
);

-- CreateTable
CREATE TABLE "SeoKeywordBudgetMonth" (
    "workspaceId" UUID NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "projectId" UUID,
    "websiteId" UUID,
    "reservedMicros" BIGINT NOT NULL DEFAULT 0,
    "settledMicros" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "SeoKeywordBudgetMonth_pkey" PRIMARY KEY ("workspaceId","scopeKey","month")
);

-- CreateIndex
CREATE UNIQUE INDEX "SeoKeywordCluster_tenant_key" ON "SeoKeywordCluster"("workspaceId", "projectId", "websiteId", "id");

-- CreateIndex
CREATE INDEX "SeoKeyword_stage_idx" ON "SeoKeyword"("workspaceId", "projectId", "websiteId", "status", "stage");

-- CreateIndex
CREATE UNIQUE INDEX "SeoKeyword_tenant_key" ON "SeoKeyword"("workspaceId", "projectId", "websiteId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SeoKeyword_market_key" ON "SeoKeyword"("workspaceId", "projectId", "websiteId", "normalized", "country", "language");

-- CreateIndex
CREATE INDEX "SeoKeywordMeasurement_history_idx" ON "SeoKeywordMeasurement"("workspaceId", "projectId", "websiteId", "keywordId", "observedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SeoKeywordMeasurement_research_key" ON "SeoKeywordMeasurement"("workspaceId", "projectId", "websiteId", "keywordId", "researchId");

-- CreateIndex
CREATE INDEX "SeoKeywordResearch_cache_idx" ON "SeoKeywordResearch"("workspaceId", "projectId", "websiteId", "requestHash", "createdAt");

-- CreateIndex
CREATE INDEX "SeoKeywordResearch_history_idx" ON "SeoKeywordResearch"("workspaceId", "projectId", "websiteId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SeoKeywordResearch_idempotency_key" ON "SeoKeywordResearch"("workspaceId", "projectId", "websiteId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "SeoKeywordCluster" ADD CONSTRAINT "SeoKeywordCluster_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeoKeywordCluster" ADD CONSTRAINT "SeoKeywordCluster_parent_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId", "parentId") REFERENCES "SeoKeywordCluster"("workspaceId", "projectId", "websiteId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeoKeyword" ADD CONSTRAINT "SeoKeyword_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeoKeyword" ADD CONSTRAINT "SeoKeyword_cluster_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId", "clusterId") REFERENCES "SeoKeywordCluster"("workspaceId", "projectId", "websiteId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeoKeywordMeasurement" ADD CONSTRAINT "SeoKeywordMeasurement_keyword_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId", "keywordId") REFERENCES "SeoKeyword"("workspaceId", "projectId", "websiteId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeoKeywordFavorite" ADD CONSTRAINT "SeoKeywordFavorite_keyword_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId", "keywordId") REFERENCES "SeoKeyword"("workspaceId", "projectId", "websiteId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeoKeywordResearch" ADD CONSTRAINT "SeoKeywordResearch_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Orbit restricts application transactions to server-resolved tenant scope.
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'SeoKeywordCluster', 'SeoKeyword', 'SeoKeywordMeasurement',
    'SeoKeywordFavorite', 'SeoKeywordResearch'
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
  FOREACH table_name IN ARRAY ARRAY['SeoKeywordBudget', 'SeoKeywordBudgetMonth'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format($policy$
      CREATE POLICY workspace_and_project_scope ON %I USING (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND ("projectId" IS NULL OR "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
      ) WITH CHECK (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND ("projectId" IS NULL OR "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
      )
    $policy$, table_name);
    EXECUTE format($check$
      ALTER TABLE %I ADD CHECK (
        ("projectId" IS NULL AND "websiteId" IS NULL AND "scopeKey" = 'organization')
        OR ("projectId" IS NOT NULL AND "websiteId" IS NULL AND "scopeKey" = 'project:' || "projectId"::text)
        OR ("projectId" IS NOT NULL AND "websiteId" IS NOT NULL AND "scopeKey" = 'website:' || "websiteId"::text)
      )
    $check$, table_name);
  END LOOP;
END $$;

ALTER TABLE "SeoKeywordBudget" ADD CHECK ("limitMicros" >= 0);
ALTER TABLE "SeoKeywordBudgetMonth" ADD CHECK ("reservedMicros" >= 0 AND "settledMicros" >= 0);
