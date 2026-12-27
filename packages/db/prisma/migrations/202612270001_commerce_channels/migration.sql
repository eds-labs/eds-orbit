-- CreateTable
CREATE TABLE "CommerceInstallation" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(1000),
    "connectorType" VARCHAR(60) NOT NULL,
    "connectorVersion" VARCHAR(80),
    "apiVersion" TEXT NOT NULL DEFAULT 'v1',
    "capabilities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'inactive',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "lastSeenAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CommerceInstallation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommercePlatformAccount" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "installationId" UUID NOT NULL,
    "platformType" VARCHAR(60) NOT NULL,
    "providerNamespace" VARCHAR(200) NOT NULL,
    "externalAccountId" VARCHAR(200) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'inactive',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "lastSuccessAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CommercePlatformAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommerceChannel" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "externalChannelId" VARCHAR(200) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "kind" TEXT NOT NULL,
    "locale" VARCHAR(35) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "capabilities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'inactive',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "accessRevision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CommerceChannel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommerceKeyBinding" (
    "keyId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "installationId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disabledAt" TIMESTAMPTZ(3),
    "validUntil" TIMESTAMPTZ(3),

    CONSTRAINT "CommerceKeyBinding_pkey" PRIMARY KEY ("keyId")
);

-- CreateTable
CREATE TABLE "CommerceKeyChannelGrant" (
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "keyId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "capabilities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "revision" INTEGER NOT NULL DEFAULT 1,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "CommerceKeyChannelGrant_pkey" PRIMARY KEY ("workspaceId","projectId","keyId","channelId")
);

-- CreateTable
CREATE TABLE "CommerceDiscoveryProposal" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "installationId" UUID NOT NULL,
    "identity" CHAR(64) NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "sourceRevision" VARCHAR(160) NOT NULL,
    "sequence" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "targetId" UUID,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CommerceDiscoveryProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommerceInboxReceipt" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "installationId" UUID NOT NULL,
    "keyId" UUID NOT NULL,
    "channelId" UUID,
    "kind" TEXT NOT NULL,
    "requestRef" VARCHAR(160) NOT NULL,
    "payloadHash" CHAR(64) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'accepted',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "payload" JSONB,
    "result" JSONB,
    "errorCode" TEXT,
    "acceptedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CommerceInboxReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommerceSyncState" (
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "stream" TEXT NOT NULL,
    "appliedRevision" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMPTZ(3),
    "lastSuccessAt" TIMESTAMPTZ(3),
    "errorCode" TEXT,
    "nextRetryAt" TIMESTAMPTZ(3),

    CONSTRAINT "CommerceSyncState_pkey" PRIMARY KEY ("workspaceId","projectId","channelId","stream")
);

-- CreateTable
CREATE TABLE "CommerceChannelChange" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "stream" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "operation" TEXT NOT NULL,
    "payload" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommerceChannelChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommerceSyncSnapshot" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "stream" TEXT NOT NULL,
    "contextHash" CHAR(64) NOT NULL,
    "revision" INTEGER NOT NULL,
    "cursorId" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CommerceSyncSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommerceSyncCursor" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "stream" TEXT NOT NULL,
    "contextHash" CHAR(64) NOT NULL,
    "revision" INTEGER NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CommerceSyncCursor_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CommerceInstallation_workspaceId_projectId_status_id_idx" ON "CommerceInstallation"("workspaceId", "projectId", "status", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CommerceInstallation_workspaceId_projectId_id_key" ON "CommerceInstallation"("workspaceId", "projectId", "id");

-- CreateIndex
CREATE INDEX "CommercePlatformAccount_workspaceId_projectId_installationI_idx" ON "CommercePlatformAccount"("workspaceId", "projectId", "installationId", "status", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CommercePlatformAccount_workspaceId_projectId_id_key" ON "CommercePlatformAccount"("workspaceId", "projectId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CommerceAccount_identity_key" ON "CommercePlatformAccount"("workspaceId", "projectId", "platformType", "providerNamespace", "externalAccountId");

-- CreateIndex
CREATE INDEX "CommerceChannel_workspaceId_projectId_status_id_idx" ON "CommerceChannel"("workspaceId", "projectId", "status", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CommerceChannel_workspaceId_projectId_id_key" ON "CommerceChannel"("workspaceId", "projectId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CommerceChannel_identity_key" ON "CommerceChannel"("workspaceId", "projectId", "accountId", "externalChannelId");

-- CreateIndex
CREATE INDEX "CommerceKeyBinding_workspaceId_projectId_installationId_key_idx" ON "CommerceKeyBinding"("workspaceId", "projectId", "installationId", "keyId");

-- CreateIndex
CREATE UNIQUE INDEX "CommerceKeyBinding_workspaceId_projectId_keyId_key" ON "CommerceKeyBinding"("workspaceId", "projectId", "keyId");

-- CreateIndex
CREATE INDEX "CommerceKeyChannelGrant_workspaceId_projectId_channelId_idx" ON "CommerceKeyChannelGrant"("workspaceId", "projectId", "channelId");

-- CreateIndex
CREATE INDEX "CommerceDiscoveryProposal_workspaceId_projectId_status_id_idx" ON "CommerceDiscoveryProposal"("workspaceId", "projectId", "status", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CommerceDiscoveryProposal_workspaceId_projectId_id_key" ON "CommerceDiscoveryProposal"("workspaceId", "projectId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CommerceDiscovery_identity_key" ON "CommerceDiscoveryProposal"("workspaceId", "projectId", "installationId", "identity");

-- CreateIndex
CREATE INDEX "CommerceInboxReceipt_workspaceId_projectId_channelId_state_idx" ON "CommerceInboxReceipt"("workspaceId", "projectId", "channelId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "CommerceInboxReceipt_workspaceId_projectId_id_key" ON "CommerceInboxReceipt"("workspaceId", "projectId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CommerceInbox_identity_key" ON "CommerceInboxReceipt"("workspaceId", "projectId", "installationId", "kind", "requestRef");

-- CreateIndex
CREATE INDEX "CommerceChannelChange_workspaceId_projectId_createdAt_idx" ON "CommerceChannelChange"("workspaceId", "projectId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CommerceChange_revision_key" ON "CommerceChannelChange"("workspaceId", "projectId", "channelId", "stream", "revision");

-- CreateIndex
CREATE INDEX "CommerceSyncSnapshot_workspaceId_projectId_expiresAt_idx" ON "CommerceSyncSnapshot"("workspaceId", "projectId", "expiresAt");

-- CreateIndex
CREATE INDEX "CommerceSyncCursor_workspaceId_projectId_expiresAt_idx" ON "CommerceSyncCursor"("workspaceId", "projectId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "CommerceCursor_position_key" ON "CommerceSyncCursor"("workspaceId", "projectId", "channelId", "stream", "contextHash", "revision");

-- AddForeignKey
ALTER TABLE "CommerceInstallation" ADD CONSTRAINT "CommerceInstallation_workspaceId_projectId_fkey" FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommercePlatformAccount" ADD CONSTRAINT "CommercePlatformAccount_workspaceId_projectId_installation_fkey" FOREIGN KEY ("workspaceId", "projectId", "installationId") REFERENCES "CommerceInstallation"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceChannel" ADD CONSTRAINT "CommerceChannel_workspaceId_projectId_accountId_fkey" FOREIGN KEY ("workspaceId", "projectId", "accountId") REFERENCES "CommercePlatformAccount"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceKeyBinding" ADD CONSTRAINT "CommerceKeyBinding_workspaceId_projectId_installationId_fkey" FOREIGN KEY ("workspaceId", "projectId", "installationId") REFERENCES "CommerceInstallation"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceKeyBinding" ADD CONSTRAINT "CommerceKeyBinding_workspaceId_projectId_keyId_fkey" FOREIGN KEY ("workspaceId", "projectId", "keyId") REFERENCES "ApiKey"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceKeyChannelGrant" ADD CONSTRAINT "CommerceKeyChannelGrant_workspaceId_projectId_keyId_fkey" FOREIGN KEY ("workspaceId", "projectId", "keyId") REFERENCES "CommerceKeyBinding"("workspaceId", "projectId", "keyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceKeyChannelGrant" ADD CONSTRAINT "CommerceKeyChannelGrant_workspaceId_projectId_channelId_fkey" FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceDiscoveryProposal" ADD CONSTRAINT "CommerceDiscoveryProposal_workspaceId_projectId_installati_fkey" FOREIGN KEY ("workspaceId", "projectId", "installationId") REFERENCES "CommerceInstallation"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceInboxReceipt" ADD CONSTRAINT "CommerceInboxReceipt_workspaceId_projectId_installationId_fkey" FOREIGN KEY ("workspaceId", "projectId", "installationId") REFERENCES "CommerceInstallation"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceSyncState" ADD CONSTRAINT "CommerceSyncState_workspaceId_projectId_channelId_fkey" FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceChannelChange" ADD CONSTRAINT "CommerceChannelChange_workspaceId_projectId_channelId_fkey" FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceSyncSnapshot" ADD CONSTRAINT "CommerceSyncSnapshot_workspaceId_projectId_channelId_fkey" FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceSyncCursor" ADD CONSTRAINT "CommerceSyncCursor_workspaceId_projectId_channelId_fkey" FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel"("workspaceId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Restrict every Commerce table to the current workspace and project.
DO $$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'CommerceInstallation', 'CommercePlatformAccount', 'CommerceChannel',
    'CommerceKeyBinding', 'CommerceKeyChannelGrant', 'CommerceDiscoveryProposal',
    'CommerceInboxReceipt', 'CommerceSyncState', 'CommerceChannelChange',
    'CommerceSyncSnapshot', 'CommerceSyncCursor'
  ] LOOP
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

ALTER TABLE "CommerceInstallation" ADD CHECK ("status" IN ('active', 'inactive', 'archived'));
ALTER TABLE "CommercePlatformAccount" ADD CHECK ("status" IN ('active', 'inactive', 'archived'));
ALTER TABLE "CommerceChannel" ADD CHECK ("status" IN ('active', 'inactive', 'archived'));
ALTER TABLE "CommerceChannel" ADD CHECK ("kind" IN ('shop', 'marketplace'));

-- Administrative edits may change presentation and status, but never identity.
CREATE FUNCTION commerce_keep_identity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  field text;
BEGIN
  FOREACH field IN ARRAY TG_ARGV LOOP
    IF to_jsonb(OLD)->field IS DISTINCT FROM to_jsonb(NEW)->field THEN
      RAISE EXCEPTION 'COMMERCE_IDENTITY_IMMUTABLE';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER commerce_installation_identity BEFORE UPDATE ON "CommerceInstallation"
  FOR EACH ROW EXECUTE FUNCTION commerce_keep_identity('id', 'workspaceId', 'projectId', 'connectorType');
CREATE TRIGGER commerce_account_identity BEFORE UPDATE ON "CommercePlatformAccount"
  FOR EACH ROW EXECUTE FUNCTION commerce_keep_identity('id', 'workspaceId', 'projectId', 'installationId', 'platformType', 'providerNamespace', 'externalAccountId');
CREATE TRIGGER commerce_channel_identity BEFORE UPDATE ON "CommerceChannel"
  FOR EACH ROW EXECUTE FUNCTION commerce_keep_identity('id', 'workspaceId', 'projectId', 'accountId', 'kind', 'externalChannelId');
CREATE TRIGGER commerce_binding_identity BEFORE UPDATE ON "CommerceKeyBinding"
  FOR EACH ROW EXECUTE FUNCTION commerce_keep_identity('keyId', 'workspaceId', 'projectId', 'installationId');
CREATE TRIGGER commerce_grant_identity BEFORE UPDATE ON "CommerceKeyChannelGrant"
  FOR EACH ROW EXECUTE FUNCTION commerce_keep_identity('keyId', 'channelId', 'workspaceId', 'projectId', 'capabilities');
