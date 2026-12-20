BEGIN;

-- Deferred owner-allocation validation is unnecessary after a project
-- cascade. The auth role can delete and read Project without acquiring
-- any read privilege over the Inventory-owned rows removed by the cascade.
CREATE OR REPLACE FUNCTION inventory_trace_journal_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_TABLE_NAME = 'InventoryStockTrace' THEN
    PERFORM public.inventory_check_trace_journal(NEW."workspaceId", NEW."projectId", NEW.id);
  ELSIF TG_OP = 'DELETE' THEN
    IF EXISTS (
      SELECT 1 FROM public."Project" project
      WHERE (project."workspaceId", project.id) = (OLD."workspaceId", OLD."projectId")
    ) THEN
      PERFORM public.inventory_check_trace_journal(OLD."workspaceId", OLD."projectId", OLD."traceId");
    END IF;
  ELSE
    PERFORM public.inventory_check_trace_journal(NEW."workspaceId", NEW."projectId", NEW."traceId");
  END IF;
  RETURN NULL;
END $$;

COMMIT;
