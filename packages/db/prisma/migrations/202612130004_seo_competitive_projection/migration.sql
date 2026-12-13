ALTER TABLE "SeoKeywordResearch"
  ADD COLUMN "projectionPending" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "SeoKeywordResearch_projection_idx"
  ON "SeoKeywordResearch" ("workspaceId", "projectId", "finishedAt")
  WHERE "projectionPending" = true;
