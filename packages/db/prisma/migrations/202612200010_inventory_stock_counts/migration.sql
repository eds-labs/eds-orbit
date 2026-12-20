BEGIN;

CREATE TABLE "InventoryCountSession" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "warehouseId" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('scheduled', 'cycle')),
  status text NOT NULL DEFAULT 'planned',
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  round integer NOT NULL DEFAULT 0 CHECK (round >= 0),
  "scheduledOn" date NOT NULL,
  "countedAsOf" timestamptz(3),
  "frequencyDays" integer CHECK ("frequencyDays" > 0),
  blind boolean NOT NULL DEFAULT false,
  "assigneeId" text NOT NULL,
  "itemIds" uuid[] NOT NULL CHECK (cardinality("itemIds") > 0),
  reason text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" text NOT NULL,
  CONSTRAINT inventory_count_session_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT inventory_count_session_project_fk FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CONSTRAINT inventory_count_session_warehouse_fk FOREIGN KEY ("workspaceId", "projectId", "warehouseId")
    REFERENCES "InventoryWarehouse" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT inventory_count_session_state CHECK (
    (status = 'planned' AND round = 0 AND "countedAsOf" IS NULL)
    OR (status IN ('counting', 'review', 'closed') AND round > 0 AND "countedAsOf" IS NOT NULL)
  ),
  CHECK (kind = 'cycle' OR "frequencyDays" IS NULL)
);

CREATE INDEX inventory_count_session_warehouse_idx
  ON "InventoryCountSession" ("workspaceId", "projectId", "warehouseId", "scheduledOn", id);
CREATE INDEX inventory_count_session_project_idx
  ON "InventoryCountSession" ("workspaceId", "projectId", "createdAt", id);

CREATE TABLE "InventoryCountLine" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "sessionId" uuid NOT NULL,
  round integer NOT NULL CHECK (round > 0),
  "itemId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  location text NOT NULL,
  "lotCode" text,
  serial text,
  "traceId" uuid,
  "positionVersion" integer NOT NULL CHECK ("positionVersion" > 0),
  "expectedOnHand" integer NOT NULL CHECK ("expectedOnHand" >= 0),
  "expectedInspectionOnHand" integer NOT NULL CHECK ("expectedInspectionOnHand" >= 0),
  "observedOnHand" integer CHECK ("observedOnHand" >= 0),
  "observedInspectionOnHand" integer CHECK ("observedInspectionOnHand" >= 0),
  "movementId" uuid,
  CONSTRAINT inventory_count_line_session_fk FOREIGN KEY ("workspaceId", "projectId", "sessionId")
    REFERENCES "InventoryCountSession" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT inventory_count_line_item_fk FOREIGN KEY ("workspaceId", "projectId", "articleId", "itemId")
    REFERENCES "FinanceStockItem" ("workspaceId", "projectId", "articleId", id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT inventory_count_line_trace_fk FOREIGN KEY ("workspaceId", "projectId", "itemId", "traceId")
    REFERENCES "InventoryStockTrace" ("workspaceId", "projectId", "itemId", id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT inventory_count_line_movement_fk FOREIGN KEY ("workspaceId", "projectId", "itemId", "movementId")
    REFERENCES "FinanceStockMovement" ("workspaceId", "projectId", "itemId", id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT inventory_count_line_movement_key UNIQUE ("movementId")
);
CREATE UNIQUE INDEX inventory_count_line_round_idx
  ON "InventoryCountLine" ("workspaceId", "projectId", "sessionId", round, "itemId", "traceId") NULLS NOT DISTINCT;

CREATE TABLE "InventoryCountEvent" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "sessionId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL,
  action text NOT NULL CHECK (action IN ('create', 'start', 'observe', 'recount', 'reassign', 'approve')),
  "actorId" text NOT NULL,
  payload jsonb NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT inventory_count_event_session_fk FOREIGN KEY ("workspaceId", "projectId", "sessionId")
    REFERENCES "InventoryCountSession" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT inventory_count_event_request_key UNIQUE ("workspaceId", "projectId", "requestId")
);
CREATE INDEX inventory_count_event_session_idx
  ON "InventoryCountEvent" ("workspaceId", "projectId", "sessionId", "createdAt", id);

CREATE FUNCTION inventory_count_session_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status = 'closed' OR NEW.version::bigint <> OLD.version::bigint + 1 THEN
    RAISE EXCEPTION 'Invalid inventory count revision' USING ERRCODE = '23514';
  END IF;
  IF NOT (
    (OLD.status = NEW.status AND OLD.round = NEW.round AND OLD."countedAsOf" IS NOT DISTINCT FROM NEW."countedAsOf")
    OR (OLD.status IN ('planned', 'counting', 'review') AND NEW.status = 'counting' AND NEW.round::bigint = OLD.round::bigint + 1)
    OR (OLD.status = 'counting' AND NEW.status = 'review' AND OLD.round = NEW.round AND OLD."countedAsOf" = NEW."countedAsOf")
    OR (OLD.status = 'review' AND NEW.status = 'closed' AND OLD.round = NEW.round AND OLD."countedAsOf" = NEW."countedAsOf")
  ) THEN
    RAISE EXCEPTION 'Invalid inventory count transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_count_session_transition
  BEFORE UPDATE ON "InventoryCountSession"
  FOR EACH ROW EXECUTE FUNCTION inventory_count_session_transition();

CREATE FUNCTION inventory_count_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  session_row public."InventoryCountSession"%ROWTYPE;
BEGIN
  SELECT * INTO session_row FROM public."InventoryCountSession"
    WHERE ("workspaceId", "projectId", id) = (NEW."workspaceId", NEW."projectId", NEW."sessionId");
  IF NOT FOUND OR session_row.round <> NEW.round THEN
    RAISE EXCEPTION 'Count line requires the current session round' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF session_row.status <> 'counting' OR NOT NEW."itemId" = ANY(session_row."itemIds")
      OR NEW."observedOnHand" IS NOT NULL OR NEW."observedInspectionOnHand" IS NOT NULL OR NEW."movementId" IS NOT NULL
      OR NOT EXISTS (
        SELECT 1 FROM public."FinanceStockItem" item
        JOIN public."InventoryStockLocation" bin
          ON (bin."workspaceId", bin."projectId", bin.id) = (item."workspaceId", item."projectId", item."stockLocationId")
        WHERE (item."workspaceId", item."projectId", item.id, bin."warehouseId")
          = (NEW."workspaceId", NEW."projectId", NEW."itemId", session_row."warehouseId")
      ) THEN
      RAISE EXCEPTION 'Count line requires a position in the assigned warehouse' USING ERRCODE = '23514';
    END IF;
  ELSIF (
    (NEW."observedOnHand", NEW."observedInspectionOnHand")
      IS DISTINCT FROM (OLD."observedOnHand", OLD."observedInspectionOnHand")
    AND session_row.status <> 'counting'
  ) OR (
    NEW."movementId" IS DISTINCT FROM OLD."movementId"
    AND (session_row.status <> 'review' OR OLD."movementId" IS NOT NULL OR NEW."movementId" IS NULL)
  ) THEN
    RAISE EXCEPTION 'Invalid count line change' USING ERRCODE = '23514';
  END IF;
  IF NEW."movementId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."FinanceStockMovement" movement
    WHERE (movement."workspaceId", movement."projectId", movement."itemId", movement.id)
       = (NEW."workspaceId", NEW."projectId", NEW."itemId", NEW."movementId")
      AND movement.kind = 'correction'
      AND movement.delta = NEW."observedOnHand" - NEW."expectedOnHand"
      AND movement."inspectionDelta" = NEW."observedInspectionOnHand" - NEW."expectedInspectionOnHand"
      AND movement."reservedDelta" = 0 AND movement."blockedDelta" = 0
      AND (movement.delta <> 0 OR movement."inspectionDelta" <> 0)
      AND (
        NEW."traceId" IS NULL OR EXISTS (
          SELECT 1 FROM public."InventoryStockTraceMovement" trace
          WHERE (trace."workspaceId", trace."projectId", trace."itemId", trace."traceId", trace."movementId")
            = (NEW."workspaceId", NEW."projectId", NEW."itemId", NEW."traceId", NEW."movementId")
            AND trace.delta = movement.delta AND trace."inspectionDelta" = movement."inspectionDelta"
            AND trace."reservedDelta" = 0
        )
      )
  ) THEN
    RAISE EXCEPTION 'Count line requires the exact native correction' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_count_line_guard
  BEFORE INSERT OR UPDATE ON "InventoryCountLine"
  FOR EACH ROW EXECUTE FUNCTION inventory_count_line_guard();

CREATE FUNCTION inventory_count_closure_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."InventoryCountLine" line
    WHERE (line."workspaceId", line."projectId", line."sessionId", line.round)
      = (NEW."workspaceId", NEW."projectId", NEW.id, NEW.round)
  ) OR EXISTS (
    SELECT 1 FROM public."InventoryCountLine" line
    WHERE (line."workspaceId", line."projectId", line."sessionId", line.round)
      = (NEW."workspaceId", NEW."projectId", NEW.id, NEW.round)
      AND (line."observedOnHand" IS NULL OR line."observedInspectionOnHand" IS NULL
        OR ((line."expectedOnHand", line."expectedInspectionOnHand") IS DISTINCT FROM
            (line."observedOnHand", line."observedInspectionOnHand")) <> (line."movementId" IS NOT NULL))
  ) OR NOT EXISTS (
    SELECT 1 FROM public."InventoryCountEvent" event
    WHERE (event."workspaceId", event."projectId", event."sessionId")
      = (NEW."workspaceId", NEW."projectId", NEW.id)
      AND event.action = 'approve'
  ) THEN
    RAISE EXCEPTION 'Closed count requires observations, corrections for every variance and an approval receipt'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER inventory_count_closure_guard
  AFTER INSERT OR UPDATE ON "InventoryCountSession"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.status = 'closed') EXECUTE FUNCTION inventory_count_closure_guard();

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['InventoryCountSession', 'InventoryCountLine', 'InventoryCountEvent'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY inventory_count_scope ON %I USING (
        "workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid
        AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid
      )', table_name
    );
  END LOOP;
END $$;

GRANT SELECT, INSERT ON "InventoryCountSession", "InventoryCountLine", "InventoryCountEvent" TO orbit_app;
GRANT UPDATE (status, version, round, "countedAsOf", "assigneeId") ON "InventoryCountSession" TO orbit_app;
GRANT UPDATE ("observedOnHand", "observedInspectionOnHand", "movementId") ON "InventoryCountLine" TO orbit_app;

COMMIT;
