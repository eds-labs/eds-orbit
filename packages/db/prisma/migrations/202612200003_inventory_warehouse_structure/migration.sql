BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "InventoryWarehouse" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  code text COLLATE "C" NOT NULL CHECK (code <> ''),
  name text NOT NULL,
  address jsonb,
  "siteLabel" text,
  type text NOT NULL DEFAULT 'standard' CHECK (type IN ('standard', 'external', 'fba', 'dropship', 'returns')),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  "isLegacy" boolean NOT NULL DEFAULT false CHECK ("isLegacy" = (code = 'STANDARD')),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT inventory_warehouse_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT inventory_warehouse_code_key UNIQUE ("workspaceId", "projectId", code),
  CONSTRAINT inventory_warehouse_project_fkey FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX inventory_warehouse_legacy_key
  ON "InventoryWarehouse" ("workspaceId", "projectId") WHERE "isLegacy";

CREATE TABLE "InventoryStockLocation" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "warehouseId" uuid NOT NULL,
  "parentId" uuid CHECK ("parentId" <> id),
  code text COLLATE "C" NOT NULL CHECK (code <> ''),
  name text NOT NULL,
  zone text CHECK (zone IN ('receiving', 'shipping', 'picking', 'quarantine', 'storage')),
  barcode text COLLATE "C" CHECK (barcode <> ''),
  "capacityVolumeCm3" numeric(18, 3) CHECK ("capacityVolumeCm3" > 0 AND "capacityVolumeCm3" <> 'NaN'::numeric),
  "capacityWeightG" numeric(18, 3) CHECK ("capacityWeightG" > 0 AND "capacityWeightG" <> 'NaN'::numeric),
  active boolean NOT NULL DEFAULT true,
  "salesEnabled" boolean NOT NULL DEFAULT true,
  "reservationEnabled" boolean NOT NULL DEFAULT true,
  "isDefault" boolean NOT NULL DEFAULT false,
  "legacyKey" text COLLATE "C" NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT inventory_stock_location_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT inventory_stock_location_parent_scope_key UNIQUE ("workspaceId", "projectId", "warehouseId", id),
  CONSTRAINT inventory_stock_location_code_key UNIQUE ("workspaceId", "projectId", "warehouseId", code),
  CONSTRAINT inventory_stock_location_barcode_key UNIQUE ("workspaceId", "projectId", barcode),
  CONSTRAINT inventory_stock_location_legacy_key UNIQUE ("workspaceId", "projectId", "legacyKey"),
  CONSTRAINT inventory_stock_location_binding_key UNIQUE ("workspaceId", "projectId", id, "legacyKey"),
  CONSTRAINT inventory_stock_location_warehouse_fkey FOREIGN KEY ("workspaceId", "projectId", "warehouseId")
    REFERENCES "InventoryWarehouse" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT inventory_stock_location_parent_fkey FOREIGN KEY ("workspaceId", "projectId", "warehouseId", "parentId")
    REFERENCES "InventoryStockLocation" ("workspaceId", "projectId", "warehouseId", id)
    DEFERRABLE INITIALLY IMMEDIATE
);

CREATE UNIQUE INDEX inventory_stock_location_default_key
  ON "InventoryStockLocation" ("workspaceId", "projectId", "warehouseId") WHERE "isDefault";
CREATE INDEX inventory_stock_location_parent_idx
  ON "InventoryStockLocation" ("workspaceId", "projectId", "warehouseId", "parentId");

CREATE TABLE "InventoryArticleStockLocation" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "locationId" uuid NOT NULL,
  "isDefault" boolean NOT NULL DEFAULT false,
  "pickRank" integer CHECK ("pickRank" > 0),
  CHECK ("isDefault" OR "pickRank" IS NOT NULL),
  CONSTRAINT "InventoryArticleStockLocation_pkey" PRIMARY KEY ("workspaceId", "projectId", "articleId", "locationId"),
  CONSTRAINT inventory_article_stock_location_article_fkey FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT inventory_article_stock_location_location_fkey FOREIGN KEY ("workspaceId", "projectId", "locationId")
    REFERENCES "InventoryStockLocation" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX inventory_article_stock_location_default_key
  ON "InventoryArticleStockLocation" ("workspaceId", "projectId", "articleId") WHERE "isDefault";
CREATE INDEX inventory_article_stock_location_location_idx
  ON "InventoryArticleStockLocation" ("workspaceId", "projectId", "locationId");

ALTER TABLE "FinanceStockItem" ADD COLUMN "stockLocationId" uuid;

-- One project legacy warehouse, one location per exact historical spelling. This deliberately
-- preserves whitespace, case variants, and the empty alias without guessing a canonical bin.
-- In this transaction the table owner holds the DDL lock and no other session sees RLS relaxed.
ALTER TABLE "FinanceStockItem" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "InventoryWarehouse" (id, "workspaceId", "projectId", code, name, "isLegacy")
SELECT gen_random_uuid(), scope."workspaceId", scope."projectId", 'STANDARD', 'Standard', true
FROM (SELECT DISTINCT "workspaceId", "projectId" FROM "FinanceStockItem") AS scope;

WITH aliases AS MATERIALIZED (
  SELECT w.id AS "warehouseId", w."workspaceId", w."projectId",
    exact_locations.location, gen_random_uuid() AS id
  FROM "InventoryWarehouse" w
  JOIN (SELECT DISTINCT "workspaceId", "projectId", location COLLATE "C" AS location FROM "FinanceStockItem") exact_locations
    USING ("workspaceId", "projectId")
)
INSERT INTO "InventoryStockLocation" (id, "workspaceId", "projectId", "warehouseId", code, name, "legacyKey")
SELECT id, "workspaceId", "projectId", "warehouseId", 'LEGACY-' || id,
  coalesce(nullif(btrim(location), ''), 'Legacy position'), location
FROM aliases;

UPDATE "FinanceStockItem" stock SET "stockLocationId" = place.id
FROM "InventoryStockLocation" place
WHERE stock."workspaceId" = place."workspaceId" AND stock."projectId" = place."projectId"
  AND stock.location COLLATE "C" = place."legacyKey";

ALTER TABLE "FinanceStockItem" FORCE ROW LEVEL SECURITY;
ALTER TABLE "FinanceStockItem" ADD CONSTRAINT inventory_stock_location_required CHECK ("stockLocationId" IS NOT NULL);
ALTER TABLE "FinanceStockItem" ADD CONSTRAINT inventory_stock_location_binding_fkey
  FOREIGN KEY ("workspaceId", "projectId", "stockLocationId", location)
  REFERENCES "InventoryStockLocation" ("workspaceId", "projectId", id, "legacyKey")
  DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX inventory_stock_position_location_idx
  ON "FinanceStockItem" ("workspaceId", "projectId", "stockLocationId", "articleId");

DO $$
DECLARE
  target text;
  scope_rule text := $rule$"workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid$rule$;
BEGIN
  FOREACH target IN ARRAY ARRAY['InventoryWarehouse', 'InventoryStockLocation', 'InventoryArticleStockLocation'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', target);
    EXECUTE format('CREATE POLICY project_scope ON %I USING (%s) WITH CHECK (%s)', target, scope_rule, scope_rule);
  END LOOP;
END;
$$;

-- All commands use the same project mutex as the existing inventory owner's scoped transaction.
CREATE FUNCTION inventory_warehouse_guard() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId" || ':' || NEW."projectId", 0));
  IF OLD.active AND NOT NEW.active AND EXISTS (
    SELECT 1 FROM public."FinanceStockItem" stock
    JOIN public."InventoryStockLocation" place
      ON (place."workspaceId", place."projectId", place.id) =
        (stock."workspaceId", stock."projectId", stock."stockLocationId")
    WHERE (place."workspaceId", place."projectId", place."warehouseId") = (NEW."workspaceId", NEW."projectId", NEW.id)
      AND (stock."onHand" <> 0 OR stock."inspectionOnHand" <> 0 OR stock.reserved <> 0)
  ) THEN
    RAISE EXCEPTION 'Warehouse has stock or reservations' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER inventory_warehouse_guard BEFORE UPDATE OF active ON "InventoryWarehouse"
FOR EACH ROW EXECUTE FUNCTION inventory_warehouse_guard();

CREATE FUNCTION inventory_stock_location_guard() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId" || ':' || NEW."projectId", 0));
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.id, OLD."workspaceId", OLD."projectId", OLD."warehouseId", OLD."legacyKey") IS DISTINCT FROM
       (NEW.id, NEW."workspaceId", NEW."projectId", NEW."warehouseId", NEW."legacyKey") THEN
      RAISE EXCEPTION 'Stock location identity is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.active AND NOT NEW.active AND EXISTS (
      SELECT 1 FROM public."FinanceStockItem" stock
      WHERE (stock."workspaceId", stock."projectId", stock."stockLocationId") = (NEW."workspaceId", NEW."projectId", NEW.id)
        AND (stock."onHand" <> 0 OR stock."inspectionOnHand" <> 0 OR stock.reserved <> 0)
    ) THEN
      RAISE EXCEPTION 'Stock location has stock or reservations' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."parentId" IS NOT NULL AND EXISTS (
    WITH RECURSIVE ancestors AS (
      SELECT NEW."parentId" AS id
      UNION
      SELECT place."parentId" FROM ancestors
      JOIN public."InventoryStockLocation" place ON place.id = ancestors.id
      WHERE (place."workspaceId", place."projectId", place."warehouseId") = (NEW."workspaceId", NEW."projectId", NEW."warehouseId")
        AND place."parentId" IS NOT NULL
    )
    SELECT 1 FROM ancestors WHERE id = NEW.id
  ) THEN
    RAISE EXCEPTION 'Stock location hierarchy would contain a cycle' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER inventory_stock_location_guard BEFORE INSERT OR UPDATE OF
  id, "workspaceId", "projectId", "warehouseId", "legacyKey", "parentId", active ON "InventoryStockLocation"
FOR EACH ROW EXECUTE FUNCTION inventory_stock_location_guard();

CREATE FUNCTION inventory_stock_position_guard() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
DECLARE
  warehouse_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId" || ':' || NEW."projectId", 0));
  IF TG_OP = 'UPDATE' THEN
    IF (OLD."stockLocationId", OLD.location) IS DISTINCT FROM (NEW."stockLocationId", NEW.location) THEN
      RAISE EXCEPTION 'Stock position binding is immutable' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."stockLocationId" IS NULL THEN
    -- Compatibility for the previously deployed owner and existing legacy position commands.
    SELECT id INTO NEW."stockLocationId" FROM public."InventoryStockLocation"
    WHERE ("workspaceId", "projectId", "legacyKey") = (NEW."workspaceId", NEW."projectId", NEW.location COLLATE "C");
    IF NEW."stockLocationId" IS NULL THEN
      SELECT id INTO warehouse_id FROM public."InventoryWarehouse"
      WHERE ("workspaceId", "projectId") = (NEW."workspaceId", NEW."projectId") AND "isLegacy";
      IF warehouse_id IS NULL THEN
        warehouse_id := gen_random_uuid();
        INSERT INTO public."InventoryWarehouse" (id, "workspaceId", "projectId", code, name, "isLegacy")
        VALUES (warehouse_id, NEW."workspaceId", NEW."projectId", 'STANDARD', 'Standard', true);
      END IF;
      NEW."stockLocationId" := gen_random_uuid();
      INSERT INTO public."InventoryStockLocation" (id, "workspaceId", "projectId", "warehouseId", code, name, "legacyKey")
      VALUES (NEW."stockLocationId", NEW."workspaceId", NEW."projectId", warehouse_id, 'LEGACY-' || NEW."stockLocationId",
        coalesce(nullif(btrim(NEW.location), ''), 'Legacy position'), NEW.location);
    END IF;
  END IF;
  IF (TG_OP = 'INSERT' OR NEW."onHand" <> 0 OR NEW."inspectionOnHand" <> 0 OR NEW.reserved <> 0)
     AND NOT EXISTS (
       SELECT 1 FROM public."InventoryStockLocation" place
       JOIN public."InventoryWarehouse" warehouse ON (warehouse."workspaceId", warehouse."projectId", warehouse.id)
         = (place."workspaceId", place."projectId", place."warehouseId")
       WHERE (place."workspaceId", place."projectId", place.id) = (NEW."workspaceId", NEW."projectId", NEW."stockLocationId")
         AND place.active AND warehouse.active
     ) THEN
    RAISE EXCEPTION 'Stock location is absent or inactive' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER inventory_stock_position_guard BEFORE INSERT OR UPDATE OF
  location, "stockLocationId", "onHand", "inspectionOnHand", reserved ON "FinanceStockItem"
FOR EACH ROW EXECUTE FUNCTION inventory_stock_position_guard();

GRANT SELECT, INSERT, UPDATE ON "InventoryWarehouse", "InventoryStockLocation" TO orbit_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "InventoryArticleStockLocation" TO orbit_app;

COMMIT;
