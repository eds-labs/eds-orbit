BEGIN;
-- CreateTable
CREATE TABLE "PackWorkstation" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "warehouseId" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "printRoutes" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PackWorkstation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PackDevice" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "stationId" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "enrollmentHash" TEXT,
    "enrollmentEnds" TIMESTAMPTZ(3),
    "credentialHash" TEXT,
    "activatedAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),
    "lastSeenAt" TIMESTAMPTZ(3),
    "appVersion" TEXT,

    CONSTRAINT "PackDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PackStationGrant" (
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "stationId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL,

    CONSTRAINT "PackStationGrant_pkey" PRIMARY KEY ("workspaceId","projectId","stationId","userId")
);

-- CreateTable
CREATE TABLE "PackPilotRoute" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "methodId" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "PackPilotRoute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PackTask" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "pickId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "routeRevision" INTEGER NOT NULL,
    "methodId" UUID NOT NULL,
    "methodRevision" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "deliveryId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PackTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PackSession" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "stationId" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "generation" INTEGER NOT NULL DEFAULT 1,
    "leaseUntil" TIMESTAMPTZ(3) NOT NULL,
    "draft" JSONB NOT NULL,
    "hasEvidence" BOOLEAN NOT NULL DEFAULT false,
    "deliveryId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PackSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PackReceipt" (
    "workspaceId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "requestHash" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PackReceipt_pkey" PRIMARY KEY ("workspaceId","projectId","sessionId","requestId")
);

-- CreateIndex
CREATE INDEX "PackWorkstation_projectId_warehouseId_enabled_idx" ON "PackWorkstation"("projectId", "warehouseId", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "PackWorkstation_workspaceId_projectId_id_key" ON "PackWorkstation"("workspaceId", "projectId", "id");

-- CreateIndex
CREATE INDEX "PackDevice_projectId_stationId_idx" ON "PackDevice"("projectId", "stationId");

-- CreateIndex
CREATE UNIQUE INDEX "PackDevice_workspaceId_projectId_id_key" ON "PackDevice"("workspaceId", "projectId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PackPilotRoute_workspaceId_projectId_warehouseId_methodId_key" ON "PackPilotRoute"("workspaceId", "projectId", "warehouseId", "methodId");

-- CreateIndex
CREATE INDEX "PackTask_workspaceId_projectId_orderId_status_idx" ON "PackTask"("workspaceId", "projectId", "orderId", "status");

-- CreateIndex
CREATE INDEX "PackTask_workspaceId_projectId_warehouseId_status_createdAt_idx" ON "PackTask"("workspaceId", "projectId", "warehouseId", "status", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PackTask_workspaceId_projectId_pickId_key" ON "PackTask"("workspaceId", "projectId", "pickId");

-- CreateIndex
CREATE INDEX "PackSession_workspaceId_projectId_stationId_status_idx" ON "PackSession"("workspaceId", "projectId", "stationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PackSession_workspaceId_projectId_taskId_key" ON "PackSession"("workspaceId", "projectId", "taskId");


-- Only the restricted, project-scoped application connection can see pack data.
DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'PackWorkstation', 'PackDevice', 'PackStationGrant', 'PackPilotRoute',
    'PackTask', 'PackSession', 'PackReceipt'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format($policy$
      CREATE POLICY tenant ON %I USING (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      )
    $policy$, table_name);
  END LOOP;
END $$;

CREATE UNIQUE INDEX "PackSession_open_order_key" ON "PackSession" ("workspaceId", "projectId", "orderId")
  WHERE status IN ('active', 'paused', 'checked');
CREATE UNIQUE INDEX "PackSession_active_station_key" ON "PackSession" ("workspaceId", "projectId", "stationId")
  WHERE status IN ('active', 'checked');

ALTER TABLE "PackDevice" ADD FOREIGN KEY ("workspaceId", "projectId", "stationId")
  REFERENCES "PackWorkstation" ("workspaceId", "projectId", "id");
ALTER TABLE "PackStationGrant" ADD FOREIGN KEY ("workspaceId", "projectId", "stationId")
  REFERENCES "PackWorkstation" ("workspaceId", "projectId", "id");

GRANT SELECT, INSERT, UPDATE ON "PackWorkstation", "PackDevice", "PackPilotRoute", "PackTask", "PackSession" TO orbit_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "PackStationGrant" TO orbit_app;
GRANT SELECT, INSERT ON "PackReceipt" TO orbit_app;

COMMIT;
