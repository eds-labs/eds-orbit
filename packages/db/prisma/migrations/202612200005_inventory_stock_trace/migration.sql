BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "InventoryArticle"
  ADD COLUMN "trackingMode" text NOT NULL DEFAULT 'none',
  ADD COLUMN "trackingRotation" text NOT NULL DEFAULT 'fifo',
  ADD COLUMN "trackingExpiryRequired" boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT inventory_article_tracking_policy CHECK (
    "trackingMode" IN ('none', 'lot', 'serial')
    AND "trackingRotation" IN ('fifo', 'fefo')
    AND ("trackingRotation" <> 'fefo' OR "trackingExpiryRequired")
    AND ("trackingMode" <> 'none' OR ("trackingRotation" = 'fifo' AND NOT "trackingExpiryRequired"))
    AND ("trackingMode" = 'none' OR ("stockMode" = 'tracked' AND "articleType" IN ('stock', 'packaging')))
  );

ALTER TABLE "FinanceStockItem" ADD CONSTRAINT inventory_stock_item_trace_scope_key UNIQUE ("workspaceId", "projectId", "articleId", id);
ALTER TABLE "FinanceStockMovement" ADD CONSTRAINT inventory_stock_movement_trace_scope_key UNIQUE ("workspaceId", "projectId", "itemId", id);
ALTER TABLE "FinanceSaleLine" ADD CONSTRAINT inventory_sale_line_trace_scope_key UNIQUE ("workspaceId", "projectId", id);

CREATE TABLE "InventoryStockLot" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  code text NOT NULL CHECK (code = btrim(code) AND length(code) BETWEEN 1 AND 160),
  "expiresOn" date,
  CONSTRAINT inventory_stock_lot_scope_key UNIQUE ("workspaceId", "projectId", "articleId", id),
  CONSTRAINT inventory_stock_lot_code_key UNIQUE ("workspaceId", "projectId", "articleId", code),
  FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

CREATE TABLE "InventoryStockTrace" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "itemId" uuid NOT NULL,
  "lotId" uuid,
  serial text CHECK (serial = btrim(serial) AND length(serial) BETWEEN 1 AND 160),
  "receiptMovementId" uuid NOT NULL,
  "receivedAt" timestamptz(3) NOT NULL,
  "onHand" integer NOT NULL DEFAULT 0,
  reserved integer NOT NULL DEFAULT 0,
  "inspectionOnHand" integer NOT NULL DEFAULT 0,
  CHECK ("lotId" IS NOT NULL OR serial IS NOT NULL),
  CHECK ("onHand" >= 0 AND reserved BETWEEN 0 AND "onHand" AND "inspectionOnHand" >= 0),
  CHECK (serial IS NULL OR "onHand" + "inspectionOnHand" <= 1),
  CONSTRAINT inventory_stock_trace_scope_key UNIQUE ("workspaceId", "projectId", "itemId", id),
  CONSTRAINT inventory_stock_trace_serial_key UNIQUE ("workspaceId", "projectId", serial),
  FOREIGN KEY ("workspaceId", "projectId", "articleId", "itemId")
    REFERENCES "FinanceStockItem" ("workspaceId", "projectId", "articleId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "articleId", "lotId")
    REFERENCES "InventoryStockLot" ("workspaceId", "projectId", "articleId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "itemId", "receiptMovementId")
    REFERENCES "FinanceStockMovement" ("workspaceId", "projectId", "itemId", id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX inventory_stock_trace_item_idx ON "InventoryStockTrace" ("workspaceId", "projectId", "itemId", "receivedAt", id);
CREATE INDEX inventory_stock_trace_lot_idx ON "InventoryStockTrace" ("workspaceId", "projectId", "articleId", "lotId");

CREATE TABLE "InventoryStockTraceMovement" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "itemId" uuid NOT NULL,
  "traceId" uuid NOT NULL,
  "movementId" uuid NOT NULL,
  delta integer NOT NULL DEFAULT 0,
  "reservedDelta" integer NOT NULL DEFAULT 0,
  "inspectionDelta" integer NOT NULL DEFAULT 0,
  "reversesMovementId" uuid,
  PRIMARY KEY ("movementId", "traceId"),
  CHECK (delta <> 0 OR "reservedDelta" <> 0 OR "inspectionDelta" <> 0),
  CHECK ("reversesMovementId" IS DISTINCT FROM "movementId"),
  FOREIGN KEY ("workspaceId", "projectId", "itemId", "traceId")
    REFERENCES "InventoryStockTrace" ("workspaceId", "projectId", "itemId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "itemId", "movementId")
    REFERENCES "FinanceStockMovement" ("workspaceId", "projectId", "itemId", id) ON DELETE CASCADE,
  FOREIGN KEY ("reversesMovementId", "traceId")
    REFERENCES "InventoryStockTraceMovement" ("movementId", "traceId") DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX inventory_stock_trace_movement_trace_idx ON "InventoryStockTraceMovement" ("workspaceId", "projectId", "traceId");
CREATE INDEX inventory_stock_trace_movement_reversal_idx ON "InventoryStockTraceMovement" ("workspaceId", "projectId", "traceId", "reversesMovementId");

CREATE TABLE "InventoryStockTraceReservation" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "itemId" uuid NOT NULL,
  "traceId" uuid NOT NULL,
  "ownerLineId" uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY ("traceId", "ownerLineId"),
  FOREIGN KEY ("workspaceId", "projectId", "itemId", "traceId")
    REFERENCES "InventoryStockTrace" ("workspaceId", "projectId", "itemId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "ownerLineId")
    REFERENCES "FinanceSaleLine" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX inventory_stock_trace_reservation_owner_idx ON "InventoryStockTraceReservation" ("workspaceId", "projectId", "itemId", "ownerLineId");

DO $$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['InventoryStockLot','InventoryStockTrace','InventoryStockTraceMovement','InventoryStockTraceReservation']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', target);
    EXECUTE format(
      'CREATE POLICY ap04_trace_scope ON %I USING (
        "workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid
        AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid
      )', target
    );
  END LOOP;
END $$;

-- Existing integrations can still resolve the stock position. Only proven, unexpired breakdown contributes to availability.
CREATE FUNCTION inventory_trace_available(workspace uuid, project uuid, item uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN a."trackingMode" = 'none' THEN NULL
    ELSE coalesce((
      SELECT sum(t."onHand" - t.reserved)::integer
      FROM public."InventoryStockTrace" t
      LEFT JOIN public."InventoryStockLot" lot
        ON (lot."workspaceId", lot."projectId", lot."articleId", lot.id)
         = (t."workspaceId", t."projectId", t."articleId", t."lotId")
      WHERE (t."workspaceId", t."projectId", t."itemId") = (workspace, project, item)
        AND (lot."expiresOn" >= (CURRENT_TIMESTAMP AT TIME ZONE p.timezone)::date
          OR (lot."expiresOn" IS NULL AND NOT a."trackingExpiryRequired"))
    ), 0) END
  FROM public."FinanceStockItem" i
  JOIN public."InventoryArticle" a
    ON (a."workspaceId", a."projectId", a.id) = (i."workspaceId", i."projectId", i."articleId")
  JOIN public."Project" p ON (p."workspaceId", p.id) = (i."workspaceId", i."projectId")
  WHERE (i."workspaceId", i."projectId", i.id) = (workspace, project, item);
$$;

CREATE FUNCTION inventory_check_trace_balance(workspace uuid, project uuid, item uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  target record;
  total record;
BEGIN
  SELECT i."onHand", i.reserved, i."inspectionOnHand", i.blocked, a."trackingMode"
    INTO target
    FROM public."FinanceStockItem" i
    JOIN public."InventoryArticle" a ON (a."workspaceId", a."projectId", a.id) = (i."workspaceId", i."projectId", i."articleId")
    WHERE (i."workspaceId", i."projectId", i.id) = (workspace, project, item);
  IF NOT FOUND THEN RETURN; END IF;
  IF target."trackingMode" = 'none' THEN
    IF EXISTS (SELECT 1 FROM public."InventoryStockTrace" t
      WHERE (t."workspaceId", t."projectId", t."itemId") = (workspace, project, item)) THEN
      RAISE EXCEPTION 'A traced position cannot be converted to untracked stock' USING ERRCODE = '23514';
    END IF;
    RETURN;
  END IF;
  SELECT coalesce(sum(t."onHand"),0) AS "onHand", coalesce(sum(t.reserved),0) AS reserved,
         coalesce(sum(t."inspectionOnHand"),0) AS "inspectionOnHand"
    INTO total FROM public."InventoryStockTrace" t
    WHERE (t."workspaceId", t."projectId", t."itemId") = (workspace, project, item);
  IF (total."onHand", total.reserved, total."inspectionOnHand", 0)
     IS DISTINCT FROM (target."onHand", target.reserved, target."inspectionOnHand", target.blocked) THEN
    RAISE EXCEPTION 'Tracked stock must reconcile with the stock position' USING ERRCODE = '23514';
  END IF;
END $$;

CREATE FUNCTION inventory_trace_item_balance_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.inventory_check_trace_balance(NEW."workspaceId", NEW."projectId", NEW.id);
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER inventory_trace_item_balance_guard
AFTER INSERT OR UPDATE OF "onHand", reserved, "inspectionOnHand", blocked, "articleId" ON "FinanceStockItem"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_trace_item_balance_guard();

CREATE FUNCTION inventory_trace_policy_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE item uuid;
BEGIN
  IF OLD."trackingMode" IS NOT DISTINCT FROM NEW."trackingMode" AND
     OLD."trackingExpiryRequired" IS NOT DISTINCT FROM NEW."trackingExpiryRequired" THEN RETURN NULL; END IF;
  IF EXISTS (
    SELECT 1 FROM public."InventoryStockTrace" t
    LEFT JOIN public."InventoryStockLot" l ON (l."workspaceId", l."projectId", l."articleId", l.id) =
      (t."workspaceId", t."projectId", t."articleId", t."lotId")
    WHERE (t."workspaceId", t."projectId", t."articleId") = (NEW."workspaceId", NEW."projectId", NEW.id)
      AND (t."onHand" > 0 OR t."inspectionOnHand" > 0)
      AND (NEW."trackingMode" = 'none' OR (NEW."trackingMode" = 'serial') <> (t.serial IS NOT NULL)
        OR (NEW."trackingExpiryRequired" AND l."expiresOn" IS NULL))
  ) THEN RAISE EXCEPTION 'Tracking policy is incompatible with existing traced stock' USING ERRCODE = '23514'; END IF;
  FOR item IN SELECT i.id FROM public."FinanceStockItem" i
     WHERE (i."workspaceId", i."projectId", i."articleId") = (NEW."workspaceId", NEW."projectId", NEW.id)
  LOOP
    PERFORM public.inventory_check_trace_balance(NEW."workspaceId", NEW."projectId", item);
  END LOOP;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER inventory_trace_policy_guard
AFTER UPDATE OF "trackingMode", "trackingExpiryRequired" ON "InventoryArticle"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_trace_policy_guard();

CREATE FUNCTION inventory_check_trace_journal(workspace uuid, project uuid, trace uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  target record;
  posted record;
  allocated bigint;
BEGIN
  SELECT t.*, a."trackingMode", a."trackingExpiryRequired", l."expiresOn"
    INTO target FROM public."InventoryStockTrace" t
    JOIN public."InventoryArticle" a ON (a."workspaceId", a."projectId", a.id) = (t."workspaceId", t."projectId", t."articleId")
    LEFT JOIN public."InventoryStockLot" l ON (l."workspaceId", l."projectId", l."articleId", l.id) =
      (t."workspaceId", t."projectId", t."articleId", t."lotId")
    WHERE (t."workspaceId", t."projectId", t.id) = (workspace, project, trace);
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM public.inventory_check_trace_balance(workspace, project, target."itemId");
  IF (target."onHand" > 0 OR target."inspectionOnHand" > 0) AND
    ((target."trackingMode" = 'serial') <> (target.serial IS NOT NULL) OR
     (target."trackingExpiryRequired" AND target."expiresOn" IS NULL)) THEN
    RAISE EXCEPTION 'Trace does not satisfy current article tracking policy' USING ERRCODE = '23514';
  END IF;
  SELECT coalesce(sum(tm.delta),0) AS "onHand", coalesce(sum(tm."reservedDelta"),0) AS reserved,
         coalesce(sum(tm."inspectionDelta"),0) AS "inspectionOnHand"
    INTO posted FROM public."InventoryStockTraceMovement" tm
    WHERE (tm."workspaceId", tm."projectId", tm."traceId") = (workspace, project, trace);
  IF (posted."onHand", posted.reserved, posted."inspectionOnHand")
    IS DISTINCT FROM (target."onHand", target.reserved, target."inspectionOnHand")
     OR NOT EXISTS (SELECT 1 FROM public."InventoryStockTraceMovement" tm
       WHERE (tm."movementId", tm."traceId") = (target."receiptMovementId", trace)
         AND tm.delta > 0 AND tm."reservedDelta" = 0 AND tm."inspectionDelta" = 0) THEN
    RAISE EXCEPTION 'Trace balance requires a reconciled receipt and movement journal' USING ERRCODE = '23514';
  END IF;
  SELECT coalesce(sum(r.quantity),0) INTO allocated FROM public."InventoryStockTraceReservation" r
    WHERE (r."workspaceId", r."projectId", r."traceId") = (workspace, project, trace);
  IF allocated IS DISTINCT FROM target.reserved THEN
    RAISE EXCEPTION 'Traced reservations must reconcile with allocated Sales quantities' USING ERRCODE = '23514';
  END IF;
END $$;

CREATE FUNCTION inventory_trace_journal_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_TABLE_NAME = 'InventoryStockTrace' THEN
    PERFORM public.inventory_check_trace_journal(NEW."workspaceId", NEW."projectId", NEW.id);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public.inventory_check_trace_journal(OLD."workspaceId", OLD."projectId", OLD."traceId");
  ELSE
    PERFORM public.inventory_check_trace_journal(NEW."workspaceId", NEW."projectId", NEW."traceId");
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER inventory_trace_journal_guard
AFTER INSERT OR UPDATE ON "InventoryStockTrace"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_trace_journal_guard();
CREATE CONSTRAINT TRIGGER inventory_trace_reservation_journal_guard
AFTER INSERT OR UPDATE OR DELETE ON "InventoryStockTraceReservation"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_trace_journal_guard();

CREATE FUNCTION inventory_check_trace_posting(workspace uuid, project uuid, movement uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  target record;
  posted record;
BEGIN
  SELECT m.*, a."trackingMode" INTO target
    FROM public."FinanceStockMovement" m
    JOIN public."FinanceStockItem" i ON (i."workspaceId", i."projectId", i.id) = (m."workspaceId", m."projectId", m."itemId")
    JOIN public."InventoryArticle" a ON (a."workspaceId", a."projectId", a.id) = (i."workspaceId", i."projectId", i."articleId")
    WHERE (m."workspaceId", m."projectId", m.id) = (workspace, project, movement);
  IF NOT FOUND THEN RETURN; END IF;
  IF target."trackingMode" = 'none' THEN RETURN; END IF;
  SELECT coalesce(sum(tm.delta),0) AS delta, coalesce(sum(tm."reservedDelta"),0) AS "reservedDelta",
         coalesce(sum(tm."inspectionDelta"),0) AS "inspectionDelta"
    INTO posted FROM public."InventoryStockTraceMovement" tm WHERE tm."movementId" = movement;
  IF (posted.delta, posted."reservedDelta", posted."inspectionDelta")
     IS DISTINCT FROM (target.delta, target."reservedDelta", target."inspectionDelta") THEN
    RAISE EXCEPTION 'Tracked stock movement requires reconciled trace details' USING ERRCODE = '23514';
  END IF;
END $$;

CREATE FUNCTION inventory_trace_posting_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_TABLE_NAME = 'FinanceStockMovement' THEN
    PERFORM public.inventory_check_trace_posting(NEW."workspaceId", NEW."projectId", NEW.id);
  ELSE
    PERFORM public.inventory_check_trace_posting(NEW."workspaceId", NEW."projectId", NEW."movementId");
    PERFORM public.inventory_check_trace_journal(NEW."workspaceId", NEW."projectId", NEW."traceId");
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER inventory_finance_trace_posting_guard AFTER INSERT ON "FinanceStockMovement"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_trace_posting_guard();
CREATE CONSTRAINT TRIGGER inventory_detail_trace_posting_guard AFTER INSERT ON "InventoryStockTraceMovement"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_trace_posting_guard();

CREATE OR REPLACE FUNCTION inventory_set_stock(workspace uuid, project uuid, recipe uuid, warehouse text)
RETURNS TABLE("articleId" uuid, "itemId" uuid, "onHand" int, reserved int, available int, "possibleSets" int)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT c."articleId", position.id, COALESCE(position."onHand", 0), COALESCE(position.reserved, 0),
    COALESCE(position.available, 0), COALESCE(position.available, 0) / c."quantityPerSet"
  FROM public."InventorySetComponent" c
  JOIN public."InventoryArticle" a
    ON (a."workspaceId", a."projectId", a.id) = (c."workspaceId", c."projectId", c."articleId")
  LEFT JOIN LATERAL (
    SELECT min(s.id::text)::uuid AS id, max(s."onHand") AS "onHand", max(s.reserved) AS reserved,
      max(CASE WHEN place.active AND depot.active AND place."salesEnabled" AND place."reservationEnabled"
                    AND place.zone IS DISTINCT FROM 'quarantine'
               THEN coalesce(public.inventory_trace_available(s."workspaceId", s."projectId", s.id),
                             GREATEST(s."onHand" - s.reserved - s.blocked, 0))
               ELSE 0 END) AS available
    FROM public."FinanceStockItem" s
    LEFT JOIN public."InventoryStockLocation" place
      ON (place."workspaceId", place."projectId", place.id) = (s."workspaceId", s."projectId", s."stockLocationId")
    LEFT JOIN public."InventoryWarehouse" depot
      ON (depot."workspaceId", depot."projectId", depot.id) = (place."workspaceId", place."projectId", place."warehouseId")
    WHERE (s."workspaceId", s."projectId", s."articleId", s.location) =
        (c."workspaceId", c."projectId", c."articleId", warehouse)
      AND a."stockMode" = 'tracked' AND a."articleType" IN ('stock','packaging')
      AND a.lifecycle IN ('active','discontinued')
    HAVING count(*) = 1
  ) position ON true
  WHERE c."workspaceId" = workspace AND c."projectId" = project AND c."versionId" = recipe
  ORDER BY c."sortOrder";
$$;

GRANT SELECT, INSERT ON "InventoryStockLot", "InventoryStockTrace", "InventoryStockTraceMovement" TO orbit_app;
GRANT UPDATE ("onHand", reserved, "inspectionOnHand") ON "InventoryStockTrace" TO orbit_app;
GRANT SELECT, INSERT, DELETE ON "InventoryStockTraceReservation" TO orbit_app;
GRANT UPDATE (quantity) ON "InventoryStockTraceReservation" TO orbit_app;

COMMIT;
