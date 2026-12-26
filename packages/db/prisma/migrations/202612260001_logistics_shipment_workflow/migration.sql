BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceShipment"
  ADD COLUMN "workflowVersion" integer NOT NULL DEFAULT 1,
  ADD COLUMN "cancellationState" text NOT NULL DEFAULT 'active',
  ADD COLUMN cancellation jsonb,
  ADD COLUMN "handedOverAt" timestamptz(3),
  ADD COLUMN "workflowTrackingCheckedAt" timestamptz(3),
  ADD COLUMN "workflowReplacesId" uuid,
  ADD CONSTRAINT logistics_shipment_workflow_check CHECK (
    "workflowVersion" > 0
    AND "cancellationState" IN ('active', 'void_pending', 'cancelled')
    AND ("cancellationState" = 'active' OR cancellation IS NOT NULL)
    AND ("workflowReplacesId" IS NULL OR "workflowReplacesId" <> id)
  ),
  ADD CONSTRAINT logistics_shipment_replacement_fk
    FOREIGN KEY ("projectId", "workflowReplacesId") REFERENCES "FinanceShipment" ("projectId", id);

CREATE UNIQUE INDEX logistics_shipment_active_replacement_idx
  ON "FinanceShipment" ("projectId", "workflowReplacesId")
  WHERE "workflowReplacesId" IS NOT NULL AND "cancellationState" <> 'cancelled';

CREATE FUNCTION logistics_preserve_committed_parcel()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF ROW(OLD.parcel, OLD.lines) IS DISTINCT FROM ROW(NEW.parcel, NEW.lines)
    AND (OLD."bookingState" NOT IN ('managed_pending', 'pickup_pending', 'pending')
      OR OLD.status <> 'pending' OR OLD."cancellationState" <> 'active'
      OR OLD."labelFileId" IS NOT NULL OR OLD."handedOverAt" IS NOT NULL
      OR OLD."bookingId" IS NOT NULL OR OLD."leaseToken" IS NOT NULL)
  THEN
    RAISE EXCEPTION 'Committed parcel is immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER logistics_shipment_preserve_committed_parcel
BEFORE UPDATE OF parcel, lines ON "FinanceShipment"
FOR EACH ROW EXECUTE FUNCTION logistics_preserve_committed_parcel();

CREATE TABLE "LogisticsShipmentBatch" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  id uuid NOT NULL,
  "actorId" text NOT NULL,
  action text NOT NULL CHECK (action IN ('book', 'print', 'handover')),
  "requestHash" text NOT NULL,
  entries jsonb NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY ("projectId", id),
  FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

ALTER TABLE "LogisticsShipmentBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LogisticsShipmentBatch" FORCE ROW LEVEL SECURITY;

CREATE POLICY shipment_batch_actor_scope ON "LogisticsShipmentBatch"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
    AND "actorId" = nullif(current_setting('app.user_id', true), '')
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
    AND "actorId" = nullif(current_setting('app.user_id', true), '')
  );

GRANT UPDATE (parcel, lines, "workflowVersion", "cancellationState", cancellation,
  "handedOverAt", "workflowTrackingCheckedAt") ON "FinanceShipment" TO orbit_app;
GRANT SELECT, INSERT ON "LogisticsShipmentBatch" TO orbit_app;
GRANT UPDATE (entries, "updatedAt") ON "LogisticsShipmentBatch" TO orbit_app;

COMMIT;
