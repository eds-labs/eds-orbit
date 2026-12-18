BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceSaleOrder"
  ADD COLUMN "draftReference" text,
  ADD CONSTRAINT finance_sale_order_draft_reference_format
    CHECK ("draftReference" COLLATE "C" ~ '^ENT-[0-9]{4}-[0-9]{6,}$');

CREATE UNIQUE INDEX "FinanceSaleOrder_projectId_draftReference_key"
  ON "FinanceSaleOrder" ("projectId", "draftReference");

CREATE TABLE "SalesOrderDraftCounter" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  year integer NOT NULL CHECK (year BETWEEN 1 AND 9999),
  "lastNumber" bigint NOT NULL CHECK ("lastNumber" > 0),
  PRIMARY KEY ("workspaceId", "projectId", year),
  FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

ALTER TABLE "SalesOrderDraftCounter" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesOrderDraftCounter" FORCE ROW LEVEL SECURITY;
CREATE POLICY sales_order_draft_counter_scope ON "SalesOrderDraftCounter"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );
GRANT SELECT, INSERT, UPDATE ("lastNumber") ON "SalesOrderDraftCounter" TO orbit_app;

CREATE FUNCTION sales_format_order_draft_reference(year integer, number bigint) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
  SELECT 'ENT-' || lpad(year::text, 4, '0') || '-' || lpad(number::text, greatest(6, length(number::text)), '0');
$$;
REVOKE ALL ON FUNCTION sales_format_order_draft_reference(integer, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sales_format_order_draft_reference(integer, bigint) TO orbit_app;

-- Enumerate existing draft scopes under the migration lock. Restore forced
-- RLS before writing data in each recorded project.
ALTER TABLE "FinanceSaleOrder" NO FORCE ROW LEVEL SECURITY;
CREATE TEMP TABLE sales_order_draft_reference_scopes ON COMMIT DROP AS
SELECT DISTINCT "workspaceId", "projectId" FROM "FinanceSaleOrder" WHERE status = 'draft';
ALTER TABLE "FinanceSaleOrder" FORCE ROW LEVEL SECURITY;

DO $$
DECLARE
  scope record;
BEGIN
  FOR scope IN SELECT * FROM sales_order_draft_reference_scopes ORDER BY "workspaceId", "projectId" LOOP
    PERFORM set_config('app.workspace_id', scope."workspaceId"::text, true);
    PERFORM set_config('app.project_id', scope."projectId"::text, true);

    WITH existing_drafts AS (
      SELECT id, "createdAt", extract(year FROM "createdAt" AT TIME ZONE 'UTC')::integer AS year
      FROM "FinanceSaleOrder"
      WHERE ("workspaceId", "projectId") = (scope."workspaceId", scope."projectId")
        AND status = 'draft'
    ), numbered AS (
      SELECT id, year, row_number() OVER (PARTITION BY year ORDER BY "createdAt", id) AS number
      FROM existing_drafts
    ), updated AS (
      UPDATE "FinanceSaleOrder" AS sale
        SET "draftReference" = sales_format_order_draft_reference(numbered.year, numbered.number)
        FROM numbered
        WHERE (sale."workspaceId", sale."projectId", sale.id) = (scope."workspaceId", scope."projectId", numbered.id)
        RETURNING numbered.year, numbered.number
    )
    INSERT INTO "SalesOrderDraftCounter" ("workspaceId", "projectId", year, "lastNumber")
    SELECT scope."workspaceId", scope."projectId", year, max(number) FROM updated GROUP BY year;
  END LOOP;
END;
$$;

CREATE FUNCTION sales_assign_order_draft_reference() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  reference_year integer := extract(year FROM NEW."createdAt" AT TIME ZONE 'UTC')::integer;
  reference_number bigint;
BEGIN
  IF NEW."draftReference" IS NOT NULL THEN
    RAISE EXCEPTION 'Sales order draft references are assigned by the database' USING ERRCODE = '23514';
  END IF;

  INSERT INTO public."SalesOrderDraftCounter" AS counter ("workspaceId", "projectId", year, "lastNumber")
  VALUES (NEW."workspaceId", NEW."projectId", reference_year, 1)
  ON CONFLICT ("workspaceId", "projectId", year) DO UPDATE SET "lastNumber" = counter."lastNumber" + 1
  RETURNING "lastNumber" INTO reference_number;

  UPDATE public."FinanceSaleOrder"
    SET "draftReference" = public.sales_format_order_draft_reference(reference_year, reference_number)
    WHERE ("workspaceId", "projectId", id) = (NEW."workspaceId", NEW."projectId", NEW.id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sales order draft reference requires the inserted order scope' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END;
$$;

-- AFTER INSERT runs only when a row was actually inserted, including on the
-- legacy draft creation path and with idempotent ON CONFLICT writes.
CREATE TRIGGER sales_assign_order_draft_reference
  AFTER INSERT ON "FinanceSaleOrder"
  FOR EACH ROW WHEN (NEW.status = 'draft' OR NEW."draftReference" IS NOT NULL)
  EXECUTE FUNCTION sales_assign_order_draft_reference();
REVOKE ALL ON FUNCTION sales_assign_order_draft_reference() FROM PUBLIC;

CREATE FUNCTION sales_keep_order_draft_reference() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  -- The allocator assigns the initial value through a nested update.
  IF OLD."draftReference" IS NOT NULL OR OLD.status <> 'draft' OR pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'Sales order draft reference is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER sales_keep_order_draft_reference
  BEFORE UPDATE OF "draftReference" ON "FinanceSaleOrder"
  FOR EACH ROW WHEN (OLD."draftReference" IS DISTINCT FROM NEW."draftReference")
  EXECUTE FUNCTION sales_keep_order_draft_reference();
REVOKE ALL ON FUNCTION sales_keep_order_draft_reference() FROM PUBLIC;

COMMIT;
