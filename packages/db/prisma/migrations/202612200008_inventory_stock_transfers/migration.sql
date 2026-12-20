BEGIN;

CREATE TABLE "InventoryStockTransfer" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "sourceItemId" uuid NOT NULL,
  "destinationItemId" uuid NOT NULL,
  "sourceTraceId" uuid,
  mode text NOT NULL CHECK (mode IN ('direct', 'transit')),
  status text NOT NULL DEFAULT 'draft',
  quantity integer NOT NULL CHECK (quantity > 0),
  dispatched integer NOT NULL DEFAULT 0,
  received integer NOT NULL DEFAULT 0,
  returned integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  reason text NOT NULL,
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT current_timestamp,
  CONSTRAINT inventory_stock_transfer_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT inventory_stock_transfer_project_fkey FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CONSTRAINT inventory_stock_transfer_source_fkey FOREIGN KEY ("workspaceId", "projectId", "articleId", "sourceItemId")
    REFERENCES "FinanceStockItem" ("workspaceId", "projectId", "articleId", id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT inventory_stock_transfer_destination_fkey FOREIGN KEY ("workspaceId", "projectId", "articleId", "destinationItemId")
    REFERENCES "FinanceStockItem" ("workspaceId", "projectId", "articleId", id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT inventory_stock_transfer_trace_fkey FOREIGN KEY ("workspaceId", "projectId", "sourceItemId", "sourceTraceId")
    REFERENCES "InventoryStockTrace" ("workspaceId", "projectId", "itemId", id) DEFERRABLE INITIALLY DEFERRED,
  CHECK ("sourceItemId" <> "destinationItemId"),
  CHECK (received >= 0 AND returned >= 0),
  CHECK (
    (status IN ('draft', 'canceled') AND (dispatched, received, returned) = (0, 0, 0))
    OR (status = 'dispatched' AND (dispatched, received, returned) = (quantity, 0, 0))
    OR (status = 'partially_received' AND dispatched = quantity AND received::bigint + returned BETWEEN 1 AND quantity::bigint - 1)
    OR (status = 'received' AND (dispatched, received, returned) = (quantity, quantity, 0))
    OR (status = 'returned' AND dispatched = quantity AND returned > 0 AND received::bigint + returned = quantity)
  ),
  CHECK (mode <> 'direct' OR status IN ('draft', 'received'))
);

CREATE INDEX inventory_stock_transfer_scope_created_idx
  ON "InventoryStockTransfer" ("workspaceId", "projectId", "createdAt", id);
CREATE INDEX inventory_stock_transfer_transit_idx
  ON "InventoryStockTransfer" ("workspaceId", "projectId", "articleId")
  WHERE status IN ('dispatched', 'partially_received');

CREATE FUNCTION inventory_stock_transfer_progress_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status IN ('received', 'returned', 'canceled')
     OR NEW.version::bigint <> OLD.version::bigint + 1
     OR NEW.dispatched < OLD.dispatched
     OR NEW.received < OLD.received
     OR NEW.returned < OLD.returned
     OR (NEW.dispatched, NEW.received, NEW.returned, NEW.status)
        = (OLD.dispatched, OLD.received, OLD.returned, OLD.status)
  THEN
    RAISE EXCEPTION 'Invalid stock transfer progress' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER inventory_stock_transfer_progress
  BEFORE UPDATE ON "InventoryStockTransfer"
  FOR EACH ROW EXECUTE FUNCTION inventory_stock_transfer_progress_guard();

-- The original serial trace remains the only root. A transferred unit acquires
-- a new per-position journal, linked to the root and retaining its FIFO age.
ALTER TABLE "InventoryStockTrace"
  ADD COLUMN "sourceTraceId" uuid,
  ADD CONSTRAINT inventory_stock_trace_serial_lineage_key UNIQUE ("workspaceId", "projectId", "articleId", serial, id),
  ADD CONSTRAINT inventory_stock_trace_serial_lineage_fkey
    FOREIGN KEY ("workspaceId", "projectId", "articleId", serial, "sourceTraceId")
    REFERENCES "InventoryStockTrace" ("workspaceId", "projectId", "articleId", serial, id)
    DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT inventory_stock_trace_serial_lineage_shape
    CHECK ("sourceTraceId" IS NULL OR (serial IS NOT NULL AND "sourceTraceId" <> id));

CREATE UNIQUE INDEX inventory_stock_trace_serial_root_idx
  ON "InventoryStockTrace" ("workspaceId", "projectId", serial)
  WHERE serial IS NOT NULL AND "sourceTraceId" IS NULL;
CREATE UNIQUE INDEX inventory_stock_trace_serial_live_idx
  ON "InventoryStockTrace" ("workspaceId", "projectId", serial)
  WHERE serial IS NOT NULL AND ("onHand" > 0 OR "inspectionOnHand" > 0);
CREATE INDEX inventory_stock_trace_serial_lookup_idx
  ON "InventoryStockTrace" ("workspaceId", "projectId", serial)
  WHERE serial IS NOT NULL;
ALTER TABLE "InventoryStockTrace" DROP CONSTRAINT inventory_stock_trace_serial_key;

CREATE INDEX inventory_stock_transfer_trace_transit_idx
  ON "InventoryStockTransfer" ("workspaceId", "projectId", "sourceTraceId")
  WHERE status IN ('dispatched', 'partially_received') AND "sourceTraceId" IS NOT NULL;

CREATE FUNCTION inventory_stock_transfer_serial_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  serial_code text;
  transit_quantity bigint;
  live_quantity bigint;
BEGIN
  IF TG_TABLE_NAME = 'InventoryStockTrace' THEN
    serial_code := NEW.serial;
    IF NEW."sourceTraceId" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public."InventoryStockTrace" root
      WHERE (root."workspaceId", root."projectId", root."articleId", root.serial, root.id) =
            (NEW."workspaceId", NEW."projectId", NEW."articleId", NEW.serial, NEW."sourceTraceId")
        AND root."sourceTraceId" IS NULL
        AND root."lotId" IS NOT DISTINCT FROM NEW."lotId"
        AND root."receivedAt" = NEW."receivedAt"
    ) THEN
      RAISE EXCEPTION 'Invalid canonical serial trace' USING ERRCODE = '23514';
    END IF;
  ELSE
    SELECT trace.serial INTO serial_code
    FROM public."InventoryStockTrace" trace
    WHERE (trace."workspaceId", trace."projectId", trace."itemId", trace.id) =
          (NEW."workspaceId", NEW."projectId", NEW."sourceItemId", NEW."sourceTraceId");
  END IF;
  IF serial_code IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT coalesce(sum(trace."onHand"::bigint + trace."inspectionOnHand"), 0)
    INTO live_quantity
  FROM public."InventoryStockTrace" trace
  WHERE (trace."workspaceId", trace."projectId", trace.serial) =
        (NEW."workspaceId", NEW."projectId", serial_code);
  SELECT coalesce(sum(transfer.dispatched::bigint - transfer.received - transfer.returned), 0)
    INTO transit_quantity
  FROM public."InventoryStockTrace" trace
  JOIN public."InventoryStockTransfer" transfer
    ON (transfer."workspaceId", transfer."projectId", transfer."sourceItemId", transfer."sourceTraceId") =
       (trace."workspaceId", trace."projectId", trace."itemId", trace.id)
  WHERE (trace."workspaceId", trace."projectId", trace.serial) =
        (NEW."workspaceId", NEW."projectId", serial_code)
    AND transfer.status IN ('dispatched', 'partially_received');

  IF live_quantity + transit_quantity > 1 THEN
    RAISE EXCEPTION 'The serial already exists at a position or in transit' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER inventory_stock_transfer_serial_trace_guard
  AFTER INSERT OR UPDATE ON "InventoryStockTrace"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_stock_transfer_serial_guard();
CREATE CONSTRAINT TRIGGER inventory_stock_transfer_serial_transit_guard
  AFTER INSERT OR UPDATE ON "InventoryStockTransfer"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_stock_transfer_serial_guard();

CREATE TABLE "InventoryStockTransferEvent" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "transferId" uuid,
  "outMovementId" uuid UNIQUE REFERENCES "FinanceStockMovement" (id) DEFERRABLE INITIALLY DEFERRED,
  "inMovementId" uuid UNIQUE REFERENCES "FinanceStockMovement" (id) DEFERRABLE INITIALLY DEFERRED,
  "reversesMovementId" uuid UNIQUE REFERENCES "FinanceStockMovement" (id) DEFERRABLE INITIALLY DEFERRED,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('create', 'direct', 'dispatch', 'receive', 'cancel', 'return', 'correction')),
  payload jsonb NOT NULL,
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT current_timestamp,
  CONSTRAINT inventory_stock_transfer_event_request_key UNIQUE ("workspaceId", "projectId", "requestId"),
  CONSTRAINT inventory_stock_transfer_event_project_fkey FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CONSTRAINT inventory_stock_transfer_event_transfer_fkey FOREIGN KEY ("workspaceId", "projectId", "transferId")
    REFERENCES "InventoryStockTransfer" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CHECK ((kind = 'correction') = ("transferId" IS NULL)),
  CHECK ("reversesMovementId" IS NULL OR kind = 'correction'),
  CHECK (
    (kind IN ('create', 'cancel') AND "outMovementId" IS NULL AND "inMovementId" IS NULL)
    OR (kind = 'dispatch' AND "outMovementId" IS NOT NULL AND "inMovementId" IS NULL)
    OR (kind IN ('receive', 'return') AND "outMovementId" IS NULL AND "inMovementId" IS NOT NULL)
    OR (kind = 'direct' AND "outMovementId" IS NOT NULL AND "inMovementId" IS NOT NULL)
    OR (kind = 'correction' AND (("outMovementId" IS NULL) <> ("inMovementId" IS NULL)))
  )
);

CREATE INDEX inventory_stock_transfer_event_transfer_idx
  ON "InventoryStockTransferEvent" ("workspaceId", "projectId", "transferId", "createdAt", id);

CREATE FUNCTION inventory_stock_transfer_event_movement_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  transfer public."InventoryStockTransfer"%ROWTYPE;
  outgoing public."FinanceStockMovement"%ROWTYPE;
  incoming public."FinanceStockMovement"%ROWTYPE;
  original public."FinanceStockMovement"%ROWTYPE;
  expected_in_kind text;
BEGIN
  IF NEW."transferId" IS NOT NULL THEN
    SELECT * INTO STRICT transfer FROM public."InventoryStockTransfer"
    WHERE ("workspaceId", "projectId", id) = (NEW."workspaceId", NEW."projectId", NEW."transferId");
  END IF;
  IF NEW."outMovementId" IS NOT NULL THEN
    SELECT * INTO STRICT outgoing FROM public."FinanceStockMovement"
    WHERE ("workspaceId", "projectId", id) = (NEW."workspaceId", NEW."projectId", NEW."outMovementId");
    IF outgoing.delta >= 0 OR outgoing."reservedDelta" <> 0 OR outgoing."blockedDelta" <> 0
       OR outgoing."inspectionDelta" <> 0
       OR outgoing.kind <> (CASE WHEN NEW.kind = 'correction' THEN 'correction' ELSE 'transfer_out' END)
       OR (NEW."transferId" IS NOT NULL AND outgoing."itemId" <> transfer."sourceItemId") THEN
      RAISE EXCEPTION 'Invalid outgoing stock transfer journal entry' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."inMovementId" IS NOT NULL THEN
    SELECT * INTO STRICT incoming FROM public."FinanceStockMovement"
    WHERE ("workspaceId", "projectId", id) = (NEW."workspaceId", NEW."projectId", NEW."inMovementId");
    expected_in_kind := CASE NEW.kind WHEN 'correction' THEN 'correction' WHEN 'return' THEN 'transfer_return' ELSE 'transfer_in' END;
    IF incoming.delta <= 0 OR incoming."reservedDelta" <> 0 OR incoming."blockedDelta" <> 0
       OR incoming."inspectionDelta" <> 0 OR incoming.kind <> expected_in_kind
       OR (NEW."transferId" IS NOT NULL AND incoming."itemId" <>
           (CASE WHEN NEW.kind = 'return' THEN transfer."sourceItemId" ELSE transfer."destinationItemId" END))
       OR (NEW.kind = 'direct' AND incoming.delta::bigint + outgoing.delta <> 0) THEN
      RAISE EXCEPTION 'Invalid incoming stock transfer journal entry' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."reversesMovementId" IS NOT NULL THEN
    SELECT * INTO STRICT original FROM public."FinanceStockMovement"
    WHERE ("workspaceId", "projectId", id) = (NEW."workspaceId", NEW."projectId", NEW."reversesMovementId");
    IF original."itemId" <> coalesce(outgoing."itemId", incoming."itemId")
       OR original.delta::bigint + coalesce(outgoing.delta, incoming.delta) <> 0 THEN
      RAISE EXCEPTION 'Correction journal entry does not reverse its original' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
EXCEPTION WHEN no_data_found THEN
  RAISE EXCEPTION 'Missing scoped stock transfer journal reference' USING ERRCODE = '23503';
END $$;

CREATE TRIGGER inventory_stock_transfer_event_movement
  BEFORE INSERT ON "InventoryStockTransferEvent"
  FOR EACH ROW EXECUTE FUNCTION inventory_stock_transfer_event_movement_guard();

CREATE FUNCTION inventory_stock_transfer_journal_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  transfer public."InventoryStockTransfer"%ROWTYPE;
  transfer_id uuid;
  totals record;
BEGIN
  transfer_id := CASE TG_TABLE_NAME WHEN 'InventoryStockTransfer' THEN NEW.id ELSE (to_jsonb(NEW)->>'transferId')::uuid END;
  IF transfer_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO transfer FROM public."InventoryStockTransfer"
  WHERE ("workspaceId", "projectId", id) = (NEW."workspaceId", NEW."projectId", transfer_id);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT
    coalesce(sum(-outgoing.delta::bigint), 0) AS dispatched,
    coalesce(sum(incoming.delta) FILTER (WHERE event.kind IN ('direct', 'receive')), 0) AS received,
    coalesce(sum(incoming.delta) FILTER (WHERE event.kind = 'return'), 0) AS returned
  INTO totals
  FROM public."InventoryStockTransferEvent" event
  LEFT JOIN public."FinanceStockMovement" outgoing ON outgoing.id = event."outMovementId"
  LEFT JOIN public."FinanceStockMovement" incoming ON incoming.id = event."inMovementId"
  WHERE (event."workspaceId", event."projectId", event."transferId") =
        (NEW."workspaceId", NEW."projectId", transfer_id);
  IF (transfer.dispatched, transfer.received, transfer.returned)
      IS DISTINCT FROM (totals.dispatched, totals.received, totals.returned) THEN
    RAISE EXCEPTION 'Stock transfer progress does not reconcile with the native movement journal' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER inventory_stock_transfer_journal_header
  AFTER INSERT OR UPDATE ON "InventoryStockTransfer"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_stock_transfer_journal_guard();
CREATE CONSTRAINT TRIGGER inventory_stock_transfer_journal_event
  AFTER INSERT ON "InventoryStockTransferEvent"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_stock_transfer_journal_guard();

ALTER TABLE "InventoryStockTransfer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InventoryStockTransfer" FORCE ROW LEVEL SECURITY;
CREATE POLICY inventory_stock_transfer_scope ON "InventoryStockTransfer"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

ALTER TABLE "InventoryStockTransferEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InventoryStockTransferEvent" FORCE ROW LEVEL SECURITY;
CREATE POLICY inventory_stock_transfer_event_scope ON "InventoryStockTransferEvent"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

GRANT SELECT, INSERT ON "InventoryStockTransfer", "InventoryStockTransferEvent" TO orbit_app;
GRANT UPDATE (status, dispatched, received, returned, version) ON "InventoryStockTransfer" TO orbit_app;

COMMIT;
