-- CreateTable
CREATE TABLE "CommerceContentPolicy" (
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "locales" TEXT[],
    "requirements" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "CommerceContentPolicy_pkey" PRIMARY KEY ("workspaceId","projectId","channelId")
);

-- CreateTable
CREATE TABLE "CommerceContentOverride" (
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "subjectKind" TEXT NOT NULL,
    "subjectId" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "data" JSONB NOT NULL,

    CONSTRAINT "CommerceContentOverride_pkey" PRIMARY KEY ("workspaceId","projectId","channelId","subjectKind","subjectId")
);

-- CreateTable
CREATE TABLE "CommerceTaxonomyReport" (
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "sourceSequence" BIGINT NOT NULL,
    "sourceRevision" VARCHAR(160) NOT NULL,
    "baseRevision" VARCHAR(160),
    "mode" TEXT NOT NULL,
    "parts" INTEGER NOT NULL,
    "chunks" JSONB NOT NULL,
    "taxonomy" JSONB,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMPTZ(3),

    CONSTRAINT "CommerceTaxonomyReport_pkey" PRIMARY KEY ("workspaceId", "projectId", "channelId", "id")
);

-- CreateTable
CREATE TABLE "CommerceTaxonomyMapping" (
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "nativeId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "data" JSONB NOT NULL,

    CONSTRAINT "CommerceTaxonomyMapping_pkey" PRIMARY KEY ("workspaceId","projectId","channelId","kind","nativeId")
);

-- CreateTable
CREATE TABLE "CommerceContentApproval" (
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "listingId" UUID NOT NULL,
    "articleId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "digest" CHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "approvedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedBy" UUID NOT NULL,

    CONSTRAINT "CommerceContentApproval_pkey" PRIMARY KEY ("workspaceId","projectId","channelId","listingId","version")
);

-- CreateTable
CREATE TABLE "CommerceChannelMediaRelease" (
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "assignmentId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "releasedBy" UUID NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "CommerceChannelMediaRelease_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CommerceTaxonomy_status_idx" ON "CommerceTaxonomyReport"("workspaceId", "projectId", "channelId", "status", "sourceSequence");

-- CreateIndex
CREATE UNIQUE INDEX "CommerceTaxonomy_sequence_key" ON "CommerceTaxonomyReport"("workspaceId", "projectId", "channelId", "sourceSequence");

-- CreateIndex
CREATE UNIQUE INDEX "CommerceTaxonomy_revision_key" ON "CommerceTaxonomyReport"("workspaceId", "projectId", "channelId", "sourceRevision");

-- CreateIndex
CREATE INDEX "CommerceContentApproval_article_idx" ON "CommerceContentApproval"("workspaceId", "projectId", "channelId", "articleId");

-- CreateIndex
CREATE INDEX "CommerceChannelMediaRelease_assignment_idx" ON "CommerceChannelMediaRelease"("workspaceId", "projectId", "channelId", "assignmentId");

-- AddForeignKey
ALTER TABLE "CommerceContentPolicy" ADD CONSTRAINT "CommerceContentPolicy_workspaceId_projectId_channelId_fkey" FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceContentOverride" ADD CONSTRAINT "CommerceContentOverride_workspaceId_projectId_channelId_fkey" FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceTaxonomyReport" ADD CONSTRAINT "CommerceTaxonomyReport_workspaceId_projectId_channelId_fkey" FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceTaxonomyMapping" ADD CONSTRAINT "CommerceTaxonomyMapping_workspaceId_projectId_channelId_fkey" FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceContentApproval" ADD CONSTRAINT "CommerceContentApproval_workspaceId_projectId_channelId_fkey" FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceChannelMediaRelease" ADD CONSTRAINT "CommerceChannelMediaRelease_workspaceId_projectId_channelI_fkey" FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['CommerceContentPolicy', 'CommerceContentOverride', 'CommerceTaxonomyReport', 'CommerceTaxonomyMapping', 'CommerceContentApproval', 'CommerceChannelMediaRelease'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', target);
    EXECUTE format($policy$
      CREATE POLICY project_scope ON %I USING (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      ) WITH CHECK (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      )
    $policy$, target);
  END LOOP;
END $$;

ALTER TABLE "CommerceContentOverride" ADD CHECK ("subjectKind" IN ('article', 'variant-group') AND "revision" > 0);
ALTER TABLE "CommerceTaxonomyMapping" ADD CHECK ("kind" IN ('category', 'attribute') AND "revision" > 0);
ALTER TABLE "CommerceTaxonomyReport" ADD CHECK ("sourceSequence" > 0 AND "parts" BETWEEN 1 AND 32);
ALTER TABLE "CommerceTaxonomyReport" ADD CHECK ("mode" IN ('full', 'delta') AND "status" IN ('pending', 'confirmed', 'rejected'));
ALTER TABLE "CommerceContentApproval" ADD CHECK ("version" > 0);
ALTER TABLE "CommerceCatalogProjection" DROP CONSTRAINT "CommerceCatalogProjection_kind_check";
ALTER TABLE "CommerceCatalogProjection" ADD CHECK ("kind" IN ('article', 'listing', 'content', 'taxonomy', 'category', 'attribute', 'category-mapping', 'attribute-mapping'));
CREATE UNIQUE INDEX "CommerceChannelMediaRelease_active_key" ON "CommerceChannelMediaRelease" ("workspaceId", "projectId", "channelId", "assignmentId", "versionId") WHERE "revokedAt" IS NULL;
ALTER TABLE "CommerceListing" ADD COLUMN "contentVersion" INTEGER, ADD COLUMN "contentDigest" CHAR(64);
ALTER TABLE "CommerceListing" ADD CHECK (("contentVersion" IS NULL) = ("contentDigest" IS NULL));
