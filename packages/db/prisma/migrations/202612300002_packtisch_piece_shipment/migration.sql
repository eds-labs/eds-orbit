BEGIN;

CREATE UNIQUE INDEX "PackSession_delivery_scope_key"
  ON "PackSession" ("workspaceId", "projectId", "id", "deliveryId");
CREATE UNIQUE INDEX "FinanceShipment_delivery_scope_key"
  ON "FinanceShipment" ("workspaceId", "projectId", "id", "deliveryId");

CREATE TABLE "PackPieceShipment" (
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "sessionId" UUID NOT NULL,
  "pieceId" UUID NOT NULL,
  "generation" INTEGER NOT NULL,
  "deliveryId" UUID NOT NULL,
  "shipmentId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PackPieceShipment_pkey"
    PRIMARY KEY ("workspaceId", "projectId", "sessionId", "pieceId", "generation"),
  CONSTRAINT "PackPieceShipment_generation_check" CHECK ("generation" >= 1),
  CONSTRAINT "PackPieceShipment_project_scope_fkey"
    FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  CONSTRAINT "PackPieceShipment_session_fkey"
    FOREIGN KEY ("workspaceId", "projectId", "sessionId", "deliveryId")
    REFERENCES "PackSession" ("workspaceId", "projectId", "id", "deliveryId"),
  CONSTRAINT "PackPieceShipment_shipment_fkey"
    FOREIGN KEY ("workspaceId", "projectId", "shipmentId", "deliveryId")
    REFERENCES "FinanceShipment" ("workspaceId", "projectId", "id", "deliveryId")
);

CREATE UNIQUE INDEX "PackPieceShipment_scope_shipment_key"
  ON "PackPieceShipment" ("workspaceId", "projectId", "shipmentId");
CREATE INDEX "PackPieceShipment_session_delivery_idx"
  ON "PackPieceShipment" ("workspaceId", "projectId", "sessionId", "deliveryId");

ALTER TABLE "PackPieceShipment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PackPieceShipment" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "PackPieceShipment" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);
GRANT SELECT, INSERT ON "PackPieceShipment" TO orbit_app;

COMMIT;
