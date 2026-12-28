-- AlterTable
ALTER TABLE "CommerceSyncState" ADD COLUMN     "sourceRevision" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "CommerceArticleAssignment" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "subjectKind" TEXT NOT NULL,
    "subjectId" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CommerceArticleAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommerceListing" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "articleId" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "desiredState" TEXT NOT NULL DEFAULT 'unpublished',
    "observedState" TEXT NOT NULL DEFAULT 'unknown',
    "externalProductId" VARCHAR(200),
    "externalVariantId" VARCHAR(200),
    "externalListingId" VARCHAR(200),
    "externalSku" VARCHAR(200),
    "externalIdentifiers" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "intentRevision" INTEGER NOT NULL DEFAULT 1,
    "externalSequence" BIGINT NOT NULL DEFAULT 0,
    "sourceRevision" VARCHAR(160),
    "observedFor" CHAR(64),
    "lastSyncAt" TIMESTAMPTZ(3),
    "errorCode" VARCHAR(80),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CommerceListing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommerceCatalogProjection" (
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "resourceId" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "revision" INTEGER NOT NULL,

    CONSTRAINT "CommerceCatalogProjection_pkey" PRIMARY KEY ("workspaceId","projectId","channelId","kind","resourceId")
);

-- CreateIndex
CREATE INDEX "CommerceArticleAssignment_workspaceId_projectId_subjectKind_idx" ON "CommerceArticleAssignment"("workspaceId", "projectId", "subjectKind", "subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "CommerceAssignment_identity_key" ON "CommerceArticleAssignment"("workspaceId", "projectId", "channelId", "subjectKind", "subjectId");

-- CreateIndex
CREATE INDEX "CommerceListing_channel_article_idx" ON "CommerceListing"("workspaceId", "projectId", "channelId", "articleId");

-- CreateIndex
CREATE INDEX "CommerceListing_workspaceId_projectId_articleId_idx" ON "CommerceListing"("workspaceId", "projectId", "articleId");

-- CreateIndex
CREATE INDEX "CommerceListing_external_id_idx" ON "CommerceListing"("workspaceId", "projectId", "channelId", "externalListingId");

-- CreateIndex
CREATE INDEX "CommerceListing_external_sku_idx" ON "CommerceListing"("workspaceId", "projectId", "channelId", "externalSku");

-- AddForeignKey
ALTER TABLE "CommerceArticleAssignment" ADD CONSTRAINT "CommerceArticleAssignment_workspaceId_projectId_channelId_fkey" FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceListing" ADD CONSTRAINT "CommerceListing_workspaceId_projectId_channelId_fkey" FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceCatalogProjection" ADD CONSTRAINT "CommerceCatalogProjection_workspaceId_projectId_channelId_fkey" FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['CommerceArticleAssignment', 'CommerceListing', 'CommerceCatalogProjection'] LOOP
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

ALTER TABLE "CommerceArticleAssignment" ADD CHECK ("subjectKind" IN ('article', 'variant-group'));
ALTER TABLE "CommerceArticleAssignment" ADD CHECK ("status" IN ('active', 'inactive', 'removed'));
ALTER TABLE "CommerceListing" ADD CHECK ("status" IN ('active', 'inactive', 'archived'));
ALTER TABLE "CommerceListing" ADD CHECK ("desiredState" IN ('unpublished', 'published'));
ALTER TABLE "CommerceListing" ADD CHECK ("observedState" IN ('unknown', 'pending', 'unpublished', 'published', 'error'));
ALTER TABLE "CommerceCatalogProjection" ADD CHECK ("kind" IN ('article', 'listing'));

CREATE TRIGGER commerce_assignment_identity BEFORE UPDATE ON "CommerceArticleAssignment"
  FOR EACH ROW EXECUTE FUNCTION commerce_keep_identity('id', 'workspaceId', 'projectId', 'channelId', 'subjectKind', 'subjectId');
CREATE TRIGGER commerce_listing_identity BEFORE UPDATE ON "CommerceListing"
  FOR EACH ROW EXECUTE FUNCTION commerce_keep_identity('id', 'workspaceId', 'projectId', 'channelId', 'articleId');
