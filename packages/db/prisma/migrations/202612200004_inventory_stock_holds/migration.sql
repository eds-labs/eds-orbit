BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceStockItem"
  ADD COLUMN blocked integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT inventory_stock_item_hold_scope_key UNIQUE ("workspaceId", "projectId", id),
  ADD CONSTRAINT inventory_stock_item_blocked_bound
    CHECK (blocked >= 0 AND blocked <= "onHand" - reserved);

CREATE TABLE "InventoryStockHold" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "itemId" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('block', 'reservation')),
  quantity integer NOT NULL CHECK (quantity > 0),
  reference text NOT NULL CHECK (length(btrim(reference)) BETWEEN 1 AND 160),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" timestamptz(3),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released', 'expired')),
  "closedAt" timestamptz(3),
  CHECK ("expiresAt" IS NULL OR "expiresAt" > "createdAt"),
  CHECK ((status = 'active') = ("closedAt" IS NULL)),
  CHECK ("closedAt" IS NULL OR "closedAt" >= "createdAt"),
  CHECK (status <> 'expired' OR ("expiresAt" IS NOT NULL AND "closedAt" >= "expiresAt")),
  CONSTRAINT inventory_stock_hold_item_scope_key UNIQUE ("workspaceId", "projectId", "itemId", id),
  CONSTRAINT inventory_stock_hold_item_fkey FOREIGN KEY ("workspaceId", "projectId", "itemId")
    REFERENCES "FinanceStockItem" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

CREATE INDEX inventory_stock_hold_item_status_idx
  ON "InventoryStockHold" ("workspaceId", "projectId", "itemId", status);
CREATE INDEX inventory_stock_hold_due_idx
  ON "InventoryStockHold" ("workspaceId", "projectId", "expiresAt", id)
  WHERE status = 'active' AND "expiresAt" IS NOT NULL;

ALTER TABLE "InventoryStockHold" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InventoryStockHold" FORCE ROW LEVEL SECURITY;
CREATE POLICY inventory_stock_hold_scope ON "InventoryStockHold"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

ALTER TABLE "FinanceStockMovement"
  ADD COLUMN "blockedDelta" integer NOT NULL DEFAULT 0,
  ADD COLUMN "stockHoldId" uuid,
  ADD CONSTRAINT inventory_stock_movement_hold_fkey
    FOREIGN KEY ("workspaceId", "projectId", "itemId", "stockHoldId")
    REFERENCES "InventoryStockHold" ("workspaceId", "projectId", "itemId", id)
    DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT inventory_stock_movement_block_source_check
    CHECK ("stockHoldId" IS NOT NULL OR "blockedDelta" = 0);
CREATE INDEX inventory_stock_movement_history_idx
  ON "FinanceStockMovement" ("workspaceId", "projectId", "itemId", "createdAt", id);

-- The AP04.01 guard acquires the project mutex for ordinary stock changes.
-- Include the new blocked counter so hold-only writes share it as well.
CREATE OR REPLACE TRIGGER inventory_stock_position_guard BEFORE INSERT OR UPDATE OF
  location, "stockLocationId", "onHand", "inspectionOnHand", reserved, blocked ON "FinanceStockItem"
FOR EACH ROW EXECUTE FUNCTION inventory_stock_position_guard();

CREATE FUNCTION inventory_stock_reservation_guard() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.reserved <= 0 THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.reserved <= OLD.reserved THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public."InventoryStockLocation" place
    WHERE (place."workspaceId", place."projectId", place.id) =
      (NEW."workspaceId", NEW."projectId", NEW."stockLocationId")
      AND place.active AND place."salesEnabled" AND place."reservationEnabled"
      AND place.zone IS DISTINCT FROM 'quarantine'
  ) THEN
    RAISE EXCEPTION 'Stock location cannot take new reservations' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- PostgreSQL runs the position trigger first: it resolves legacy bin bindings
-- and verifies that the warehouse and bin are active.
CREATE TRIGGER inventory_stock_reservation_guard BEFORE INSERT OR UPDATE OF reserved
  ON "FinanceStockItem" FOR EACH ROW EXECUTE FUNCTION inventory_stock_reservation_guard();

CREATE FUNCTION inventory_stock_hold_terminal_guard() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status <> 'active' OR NEW.status = 'active' THEN
    RAISE EXCEPTION 'Stock hold must move from active to a terminal state' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER inventory_stock_hold_terminal_guard BEFORE UPDATE ON "InventoryStockHold"
FOR EACH ROW EXECUTE FUNCTION inventory_stock_hold_terminal_guard();

-- Keep the existing position identity lookup intact for historically pinned sets,
-- including bins that can no longer contribute to the available set balance.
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
               THEN GREATEST(s."onHand" - s.reserved - s.blocked, 0)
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

GRANT SELECT, INSERT ON "InventoryStockHold" TO orbit_app;
GRANT UPDATE (status, "closedAt") ON "InventoryStockHold" TO orbit_app;

COMMIT;
