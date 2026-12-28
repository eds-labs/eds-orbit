ALTER TABLE "CommerceKeyChannelGrant"
  ADD COLUMN "salesPriceListIds" uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  ADD COLUMN "allowStandardPrice" boolean NOT NULL DEFAULT false,
  ADD CHECK (cardinality("salesPriceListIds") <= 20);

CREATE UNIQUE INDEX "CommerceListing_tenant_id_key"
  ON "CommerceListing" ("workspaceId", "projectId", "channelId", id);

CREATE TABLE "CommercePriceProfile" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "channelId" uuid NOT NULL,
  audience text NOT NULL CHECK (audience IN ('B2B', 'B2C')),
  currency text NOT NULL CHECK (currency IN ('EUR', 'USD', 'GBP', 'CHF', 'USDC')),
  "listId" uuid,
  "allowStandardPrice" boolean NOT NULL DEFAULT false,
  "destinationCountry" char(2),
  "requireGross" boolean NOT NULL DEFAULT false,
  enabled boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL,
  CONSTRAINT "CommercePriceProfile_tenant_id_key" UNIQUE ("workspaceId", "projectId", "channelId", id),
  CONSTRAINT "CommercePriceProfile_identity_key" UNIQUE ("workspaceId", "projectId", "channelId", audience, currency),
  FOREIGN KEY ("workspaceId", "projectId", "channelId")
    REFERENCES "CommerceChannel" ("workspaceId", "projectId", id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "CommercePriceProfile_list_fkey" FOREIGN KEY ("workspaceId", "projectId", "listId", currency)
    REFERENCES "SalesPriceList" ("workspaceId", "projectId", id, currency) ON DELETE CASCADE ON UPDATE CASCADE,
  CHECK (NOT enabled OR "listId" IS NOT NULL OR "allowStandardPrice"),
  CHECK (NOT "requireGross" OR "destinationCountry" IS NOT NULL)
);

CREATE TABLE "CommercePriceRelease" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "channelId" uuid NOT NULL,
  "listingId" uuid NOT NULL,
  "profileId" uuid NOT NULL,
  "profileRevision" integer NOT NULL CHECK ("profileRevision" > 0),
  version integer NOT NULL CHECK (version > 0),
  digest char(64) NOT NULL,
  snapshot jsonb NOT NULL,
  "approvedBy" text NOT NULL,
  "approvedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CommercePriceRelease_version_key" UNIQUE ("workspaceId", "projectId", "channelId", "listingId", "profileId", version),
  FOREIGN KEY ("workspaceId", "projectId", "channelId", "listingId")
    REFERENCES "CommerceListing" ("workspaceId", "projectId", "channelId", id) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "channelId", "profileId")
    REFERENCES "CommercePriceProfile" ("workspaceId", "projectId", "channelId", id) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "CommercePriceTarget" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "channelId" uuid NOT NULL,
  "listingId" uuid NOT NULL,
  "profileId" uuid NOT NULL,
  "releaseVersion" integer NOT NULL,
  withdrawn boolean NOT NULL DEFAULT false,
  "effectiveRevision" char(64),
  "syncedRevision" char(64),
  "lastSyncedAt" timestamptz(3),
  "nextChangeOn" date,
  "reportedSequence" bigint NOT NULL DEFAULT 0 CHECK ("reportedSequence" >= 0),
  "reportedPrice" jsonb,
  "lastReportedAt" timestamptz(3),
  CONSTRAINT "CommercePriceTarget_identity_key" UNIQUE ("workspaceId", "projectId", "channelId", "listingId", "profileId"),
  FOREIGN KEY ("workspaceId", "projectId", "channelId", "listingId", "profileId", "releaseVersion")
    REFERENCES "CommercePriceRelease" ("workspaceId", "projectId", "channelId", "listingId", "profileId", version)
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "CommercePriceTarget_due_idx" ON "CommercePriceTarget" ("workspaceId", "projectId", "nextChangeOn");

DO $$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['CommercePriceProfile', 'CommercePriceRelease', 'CommercePriceTarget'] LOOP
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

ALTER TABLE "CommerceCatalogProjection" DROP CONSTRAINT "CommerceCatalogProjection_kind_check";
ALTER TABLE "CommerceCatalogProjection" ADD CHECK ("kind" IN ('article', 'listing', 'content', 'taxonomy', 'category', 'attribute', 'category-mapping', 'attribute-mapping', 'price'));
