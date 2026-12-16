BEGIN;
SET LOCAL lock_timeout = '10s';

-- A finding is a terminal migration outcome. It keeps both the original
-- invoice and the unresolved source visible without creating mixed provenance.
CREATE FUNCTION block_sales_invoice_allocation_on_finding() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "SalesInvoiceSourceFinding" finding
    WHERE (finding."workspaceId", finding."projectId", finding."invoiceId")
      = (NEW."workspaceId", NEW."projectId", NEW."invoiceId")
  ) THEN
    RAISE EXCEPTION 'Historical invoice source is unresolved' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER sales_invoice_allocation_block_finding
  BEFORE INSERT ON "SalesInvoiceAllocation" FOR EACH ROW
  EXECUTE FUNCTION block_sales_invoice_allocation_on_finding();

COMMIT;
