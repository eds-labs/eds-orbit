-- Add native site bindings without fabricating a Matomo connection identity.
ALTER TABLE "SeoConversionGoalMapping" ALTER COLUMN "connectionId" DROP NOT NULL;
ALTER TABLE "SeoConversionGoalMapping" ADD CONSTRAINT "SeoConversionGoalMapping_provider_binding_check" CHECK (
  (provider = 'matomo' AND "connectionId" IS NOT NULL AND "siteId" ~ '^[1-9][0-9]*$') OR
  (provider = 'native' AND "connectionId" IS NULL AND "siteId" ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
);
CREATE UNIQUE INDEX "SeoConversionGoalMapping_native_identity_key" ON "SeoConversionGoalMapping" ("workspaceId", "projectId", "websiteId", provider, "siteId", "externalGoalId") WHERE "connectionId" IS NULL;
