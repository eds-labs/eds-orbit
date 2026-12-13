BEGIN;
ALTER TABLE "SeoStrategyGoal" ADD COLUMN "geoPromptId" UUID;
ALTER TABLE "SeoStrategyGoal" ADD CONSTRAINT "SeoStrategyGoal_geo_fkey"
  FOREIGN KEY ("workspaceId", "projectId", "websiteId", "geoPromptId")
  REFERENCES "SeoGeoPrompt" ("workspaceId", "projectId", "websiteId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SeoStrategyMeasure" ADD COLUMN "advancedSourceKey" TEXT;
CREATE UNIQUE INDEX "SeoStrategyMeasure_advanced_key"
  ON "SeoStrategyMeasure" ("workspaceId", "projectId", "websiteId", "advancedSourceKey");
COMMIT;
