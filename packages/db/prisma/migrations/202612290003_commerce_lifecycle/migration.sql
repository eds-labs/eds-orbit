BEGIN;

ALTER TABLE "FinanceSaleOrder" ADD COLUMN "draftCanceledAt" timestamptz(3);
ALTER TABLE "FinanceTrackingEvent" ADD COLUMN "transportVerified" boolean NOT NULL DEFAULT false;

ALTER TABLE "CommerceOrderImport" ADD CONSTRAINT "commerce_order_import_channel_scope" UNIQUE ("workspaceId","projectId","channelId",id);
ALTER TABLE "CommerceInboxReceipt" ADD CONSTRAINT "commerce_inbox_channel_scope" UNIQUE ("workspaceId","projectId","channelId",id);
ALTER TABLE "CommerceOrderMapping" ADD CONSTRAINT "commerce_order_mapping_channel_scope" UNIQUE ("workspaceId","projectId","channelId",id);

CREATE TABLE "CommerceLifecycleEvent" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL, "channelId" uuid NOT NULL,
  "orderRef" uuid, "receiptId" uuid NOT NULL UNIQUE, "objectRef" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('method','payment','fee','refund','cancellation','return')),
  "businessKey" char(64) NOT NULL, "externalRef" varchar(160) NOT NULL,
  "sourceRevision" varchar(160) NOT NULL, sequence int NOT NULL CHECK (sequence > 0),
  CONSTRAINT "CommerceLifecycleEvent_revision_key" UNIQUE ("workspaceId","projectId","channelId",kind,"businessKey","sourceRevision"),
  CONSTRAINT "CommerceLifecycleEvent_sequence_key" UNIQUE ("workspaceId","projectId","channelId",kind,"businessKey",sequence),
  FOREIGN KEY ("workspaceId","projectId","channelId") REFERENCES "CommerceChannel" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","channelId","orderRef") REFERENCES "CommerceOrderImport" ("workspaceId","projectId","channelId",id) ON DELETE CASCADE,
  CONSTRAINT "commerce_lifecycle_receipt_channel_scope" UNIQUE ("workspaceId","projectId","channelId","receiptId"),
  FOREIGN KEY ("workspaceId","projectId","channelId","receiptId") REFERENCES "CommerceInboxReceipt" ("workspaceId","projectId","channelId",id) ON DELETE CASCADE
);
CREATE INDEX "CommerceLifecycleEvent_order_idx" ON "CommerceLifecycleEvent" ("workspaceId","projectId","channelId","orderRef",kind);
CREATE INDEX "CommerceLifecycleEvent_object_idx" ON "CommerceLifecycleEvent" ("workspaceId","projectId","channelId","objectRef",sequence DESC);

CREATE TABLE "CommerceMethodRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL, "channelId" uuid NOT NULL, "mappingId" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('shipping','payment')), "externalRef" varchar(160) NOT NULL,
  version int NOT NULL CHECK (version > 0), "targetId" uuid NOT NULL, "targetVersion" int,
  "paymentTermId" uuid, "paymentTermVersion" int, enabled boolean NOT NULL DEFAULT true, "validFrom" date, "validUntil" date, standard boolean NOT NULL DEFAULT false,
  "approvedBy" text, "approvedAt" timestamptz(3) NOT NULL DEFAULT now(),
  CHECK ("validFrom" IS NULL OR "validUntil" IS NULL OR "validFrom" <= "validUntil"),
  CONSTRAINT "CommerceMethodRevision_version_key" UNIQUE ("workspaceId","projectId","mappingId",version),
  FOREIGN KEY ("workspaceId","projectId","channelId","mappingId") REFERENCES "CommerceOrderMapping" ("workspaceId","projectId","channelId",id) ON DELETE CASCADE
);
CREATE INDEX "CommerceMethodRevision_channel_idx" ON "CommerceMethodRevision" ("workspaceId","projectId","channelId",kind,"externalRef");
INSERT INTO "CommerceMethodRevision" (id,"workspaceId","projectId","channelId","mappingId",kind,"externalRef",version,"targetId")
SELECT gen_random_uuid(),"workspaceId","projectId","channelId",id,kind,"externalRef",version,"targetId"
FROM "CommerceOrderMapping" WHERE kind IN ('shipping','payment');

CREATE TABLE "CommerceLifecycleEffect" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL, "channelId" uuid NOT NULL,
  "receiptId" uuid NOT NULL UNIQUE, kind text NOT NULL, "authorityKey" char(64) NOT NULL, "nativeRef" uuid,
  CONSTRAINT "CommerceLifecycleEffect_authority_key" UNIQUE ("workspaceId","projectId",kind,"authorityKey"),
  CONSTRAINT "CommerceLifecycleEffect_native_key" UNIQUE ("workspaceId","projectId",kind,"nativeRef"),
  FOREIGN KEY ("workspaceId","projectId","channelId","receiptId") REFERENCES "CommerceLifecycleEvent" ("workspaceId","projectId","channelId","receiptId") ON DELETE CASCADE
);

CREATE TABLE "CommerceLifecycleProjection" (
  "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL, "channelId" uuid NOT NULL, stream text NOT NULL,
  "resourceId" uuid NOT NULL, digest char(64) NOT NULL,
  PRIMARY KEY ("workspaceId","projectId","channelId",stream,"resourceId"),
  FOREIGN KEY ("workspaceId","projectId","channelId") REFERENCES "CommerceChannel" ("workspaceId","projectId",id) ON DELETE CASCADE
);

DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['CommerceLifecycleEvent','CommerceMethodRevision','CommerceLifecycleEffect','CommerceLifecycleProjection'] LOOP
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

COMMIT;
