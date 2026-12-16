BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceIssuedInvoice"
  ALTER COLUMN "deliveryId" DROP NOT NULL,
  DROP CONSTRAINT "FinanceIssuedInvoice_projectId_deliveryId_key",
  ADD CONSTRAINT sales_issued_invoice_scope_key UNIQUE ("workspaceId", "projectId", id);

-- The old endpoint still has one invoice per delivery. New issues require
-- explicit child allocations and leave this compatibility reference empty.
CREATE UNIQUE INDEX sales_invoice_legacy_delivery_key
  ON "FinanceIssuedInvoice" ("projectId", "deliveryId") WHERE "deliveryId" IS NOT NULL;

ALTER TABLE "FinanceDelivery"
  ADD CONSTRAINT sales_invoice_delivery_scope_key UNIQUE ("workspaceId", "projectId", id);

CREATE TABLE "SalesInvoiceAllocation" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "invoiceId" uuid NOT NULL,
  "invoiceLineId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "orderLineId" uuid NOT NULL,
  "deliveryId" uuid,
  quantity numeric(16, 6) NOT NULL CHECK (quantity > 0),
  "unitCode" text CHECK (char_length("unitCode") BETWEEN 1 AND 160 AND "unitCode" !~ '[[:cntrl:]]'),
  "orderRevision" integer CHECK ("orderRevision" > 0),
  amount text NOT NULL CHECK (amount ~ '^[0-9]{1,90}(\.[0-9]{1,6})?$'),
  tax text NOT NULL CHECK (tax ~ '^[0-9]{1,90}(\.[0-9]{1,6})?$'),
  CONSTRAINT sales_invoice_allocation_identity UNIQUE NULLS NOT DISTINCT
    ("projectId", "invoiceId", "invoiceLineId", "deliveryId", "orderLineId"),
  CONSTRAINT sales_invoice_allocation_invoice_fk
    FOREIGN KEY ("workspaceId", "projectId", "invoiceId")
    REFERENCES "FinanceIssuedInvoice" ("workspaceId", "projectId", id)
    ON DELETE CASCADE,
  CONSTRAINT sales_invoice_allocation_order_line_fk
    FOREIGN KEY ("workspaceId", "projectId", "orderId", "orderLineId")
    REFERENCES "FinanceSaleLine" ("workspaceId", "projectId", "orderId", id)
    DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT sales_invoice_allocation_delivery_fk
    FOREIGN KEY ("workspaceId", "projectId", "deliveryId")
    REFERENCES "FinanceDelivery" ("workspaceId", "projectId", id)
    DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX sales_invoice_allocation_delivery_idx
  ON "SalesInvoiceAllocation" ("projectId", "deliveryId", "orderLineId");
CREATE INDEX sales_invoice_allocation_order_idx
  ON "SalesInvoiceAllocation" ("projectId", "orderId", "orderLineId");

CREATE TABLE "SalesInvoiceSourceFinding" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "invoiceId" uuid NOT NULL,
  reason text NOT NULL CHECK (reason = 'historical_source_uncertain'),
  PRIMARY KEY ("projectId", "invoiceId"),
  FOREIGN KEY ("workspaceId", "projectId", "invoiceId")
    REFERENCES "FinanceIssuedInvoice" ("workspaceId", "projectId", id)
    ON DELETE CASCADE
);

ALTER TABLE "SalesInvoiceAllocation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesInvoiceAllocation" FORCE ROW LEVEL SECURITY;
CREATE POLICY sales_invoice_allocation_scope ON "SalesInvoiceAllocation"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

ALTER TABLE "SalesInvoiceSourceFinding" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesInvoiceSourceFinding" FORCE ROW LEVEL SECURITY;
CREATE POLICY sales_invoice_finding_scope ON "SalesInvoiceSourceFinding"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

GRANT SELECT, INSERT ON "SalesInvoiceAllocation" TO orbit_app;
GRANT SELECT ON "SalesInvoiceSourceFinding" TO orbit_app;

CREATE FUNCTION sales_invoice_checked_decimal(value text) RETURNS numeric
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN value ~ '^[0-9]{1,90}(\.[0-9]{1,6})?$' THEN value::numeric END;
$$;

CREATE FUNCTION sales_invoice_delivery_position(
  workspace_id uuid, project_id uuid, delivery_id uuid, order_id uuid, line_id uuid
) RETURNS TABLE (entry_snapshot jsonb, revision integer)
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT entry, CASE WHEN source."orderId" IS NULL THEN delivery."orderRevision"
                     ELSE source."orderRevision" END
  FROM "FinanceDelivery" delivery
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(delivery.lines) = 'array' THEN delivery.lines ELSE '[]'::jsonb END
  ) entry
  LEFT JOIN "SalesDeliverySource" source
    ON (source."workspaceId", source."projectId", source."deliveryId", source."orderId")
      = (workspace_id, project_id, delivery_id, order_id)
  WHERE (delivery."workspaceId", delivery."projectId", delivery.id)
    = (workspace_id, project_id, delivery_id)
    AND lower(entry->>'lineId') = line_id::text
    AND (
      (source."orderId" IS NOT NULL AND lower(entry->>'orderId') = order_id::text)
      OR (
        source."orderId" IS NULL AND entry->>'orderId' IS NULL
        AND delivery."orderId" = order_id
        AND NOT EXISTS (
          SELECT 1 FROM "SalesDeliverySource" other
          WHERE (other."workspaceId", other."projectId", other."deliveryId")
            = (workspace_id, project_id, delivery_id)
        )
      )
    )
    AND (entry->>'orderRevision' IS NULL
      OR entry->>'orderRevision' = coalesce(source."orderRevision", delivery."orderRevision")::text);
$$;

CREATE FUNCTION check_sales_invoice_allocation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  issued "FinanceIssuedInvoice"%ROWTYPE;
  sold "FinanceSaleLine"%ROWTYPE;
  matched integer;
  output_position jsonb;
  source_position jsonb;
  source_revision integer;
  source_quantity numeric;
  source_used numeric;
  output_quantity numeric;
  output_amount numeric;
  output_tax numeric;
  output_used record;
  source_unit text;
  unit_count integer;
BEGIN
  -- Same transaction lock as scoped Sales writes, including the legacy issuer.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId"::text || ':' || NEW."projectId"::text, 0));
  SELECT * INTO issued FROM "FinanceIssuedInvoice"
    WHERE ("workspaceId", "projectId", id) = (NEW."workspaceId", NEW."projectId", NEW."invoiceId");
  IF NOT FOUND OR (issued."deliveryId" IS NOT NULL AND
    (issued."deliveryId" IS DISTINCT FROM NEW."deliveryId" OR NEW."invoiceLineId" <> NEW."orderLineId")) THEN
    RAISE EXCEPTION 'Invalid issued-invoice identity' USING ERRCODE = '23514';
  END IF;

  SELECT count(*), jsonb_agg(entry)->0 INTO matched, output_position
  FROM jsonb_array_elements(
    CASE WHEN jsonb_typeof(issued.snapshot->'lines') = 'array'
         THEN issued.snapshot->'lines' ELSE '[]'::jsonb END
  ) entry WHERE lower(coalesce(entry->>'positionId', entry->>'lineId')) = NEW."invoiceLineId"::text;

  output_quantity := sales_invoice_checked_decimal(output_position->>'quantity');
  output_amount := sales_invoice_checked_decimal(output_position->>'amount');
  output_tax := sales_invoice_checked_decimal(output_position->>'tax');
  IF matched <> 1 OR output_quantity IS NULL OR output_amount IS NULL OR output_tax IS NULL THEN
    RAISE EXCEPTION 'Invalid issued-invoice position' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO sold FROM "FinanceSaleLine"
    WHERE ("workspaceId", "projectId", "orderId", id)
      = (NEW."workspaceId", NEW."projectId", NEW."orderId", NEW."orderLineId");
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid Sales order position' USING ERRCODE = '23514';
  END IF;

  SELECT coalesce(sum(quantity), 0) INTO source_used FROM "SalesInvoiceAllocation"
    WHERE ("workspaceId", "projectId", "orderId", "orderLineId")
      = (NEW."workspaceId", NEW."projectId", NEW."orderId", NEW."orderLineId");
  IF source_used + NEW.quantity > sold.quantity - sold.canceled THEN
    RAISE EXCEPTION 'Sales order position already allocated' USING ERRCODE = '23514';
  END IF;

  IF NEW."deliveryId" IS NULL AND NOT EXISTS (
    SELECT 1 FROM "FinanceSaleOrder" sale
    WHERE (sale."workspaceId", sale."projectId", sale.id)
      = (NEW."workspaceId", NEW."projectId", NEW."orderId")
      AND sale.status <> 'draft'
      AND (sale."releaseVersion" IS NOT NULL OR sale."offerId" IS NOT NULL)
      AND (
        NEW."orderRevision" = coalesce(sale."releaseVersion", 1)
        OR EXISTS (
          SELECT 1 FROM "SalesOrderRevision" revision
          WHERE (revision."workspaceId", revision."projectId", revision."orderId", revision.revision)
            = (NEW."workspaceId", NEW."projectId", NEW."orderId", NEW."orderRevision")
            AND revision.document->'lineIds' ? NEW."orderLineId"::text
        )
      )
  ) THEN
    RAISE EXCEPTION 'Invalid Sales order position revision' USING ERRCODE = '23514';
  END IF;

  IF NEW."deliveryId" IS NOT NULL THEN
    SELECT count(*), jsonb_agg(entry_snapshot)->0, min(revision)
      INTO matched, source_position, source_revision
    FROM sales_invoice_delivery_position(
      NEW."workspaceId", NEW."projectId", NEW."deliveryId", NEW."orderId", NEW."orderLineId"
    );
    source_quantity := sales_invoice_checked_decimal(source_position->>'quantity');
    IF matched <> 1 OR source_quantity IS NULL OR NEW."orderRevision" IS DISTINCT FROM source_revision THEN
      RAISE EXCEPTION 'Invalid delivery position or revision' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
      SELECT 1 FROM "FinanceIssuedInvoice" other
      WHERE (other."workspaceId", other."projectId", other."deliveryId")
        = (NEW."workspaceId", NEW."projectId", NEW."deliveryId") AND other.id <> NEW."invoiceId"
    ) THEN
      RAISE EXCEPTION 'Delivery already issued through the legacy path' USING ERRCODE = '23514';
    END IF;
    SELECT coalesce(sum(quantity), 0) INTO source_used FROM "SalesInvoiceAllocation"
      WHERE ("workspaceId", "projectId", "deliveryId", "orderLineId")
        = (NEW."workspaceId", NEW."projectId", NEW."deliveryId", NEW."orderLineId");
    IF source_used + NEW.quantity > source_quantity THEN
      RAISE EXCEPTION 'Delivery position already allocated' USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT count(DISTINCT value), min(value) INTO unit_count, source_unit
    FROM unnest(ARRAY[
      output_position->>'unitCode', output_position#>>'{unitSnapshot,unitCode}',
      source_position->>'unit', source_position->>'unitCode', source_position#>>'{unitSnapshot,unitCode}',
      sold."unitSnapshot"->>'unitCode'
    ]) value WHERE value IS NOT NULL;
  IF unit_count > 1 OR NEW."unitCode" IS DISTINCT FROM source_unit THEN
    RAISE EXCEPTION 'Conflicting invoice source units' USING ERRCODE = '23514';
  END IF;

  SELECT sum(quantity) quantity, sum(amount::numeric) amount, sum(tax::numeric) tax INTO output_used
    FROM "SalesInvoiceAllocation"
    WHERE ("workspaceId", "projectId", "invoiceId", "invoiceLineId")
      = (NEW."workspaceId", NEW."projectId", NEW."invoiceId", NEW."invoiceLineId");
  IF coalesce(output_used.quantity, 0) + NEW.quantity > output_quantity
    OR coalesce(output_used.amount, 0) + NEW.amount::numeric > output_amount
    OR coalesce(output_used.tax, 0) + NEW.tax::numeric > output_tax THEN
    RAISE EXCEPTION 'Allocations exceed the invoice position' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER sales_invoice_allocation_check BEFORE INSERT ON "SalesInvoiceAllocation"
  FOR EACH ROW EXECUTE FUNCTION check_sales_invoice_allocation();

CREATE FUNCTION prevent_duplicate_legacy_invoice() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId"::text || ':' || NEW."projectId"::text, 0));
  IF EXISTS (
    SELECT 1 FROM "SalesInvoiceAllocation" source
    WHERE (source."workspaceId", source."projectId", source."deliveryId")
      = (NEW."workspaceId", NEW."projectId", NEW."deliveryId")
  ) THEN
    RAISE EXCEPTION 'Delivery already has an issued allocation' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sales_invoice_legacy_insert_check BEFORE INSERT ON "FinanceIssuedInvoice"
  FOR EACH ROW WHEN (NEW."deliveryId" IS NOT NULL) EXECUTE FUNCTION prevent_duplicate_legacy_invoice();

CREATE FUNCTION sales_invoice_assert_output_allocations(
  workspace_id uuid, project_id uuid, invoice_id uuid, invoice_line_id uuid
) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  document jsonb;
  output_count integer;
  invalid_count integer;
BEGIN
  SELECT snapshot INTO document FROM "FinanceIssuedInvoice"
    WHERE ("workspaceId", "projectId", id) = (workspace_id, project_id, invoice_id);
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT count(*), count(*) FILTER (WHERE
    actual.quantity IS NULL OR actual.quantity IS DISTINCT FROM sales_invoice_checked_decimal(entry->>'quantity')
      OR actual.amount IS DISTINCT FROM sales_invoice_checked_decimal(entry->>'amount')
      OR actual.tax IS DISTINCT FROM sales_invoice_checked_decimal(entry->>'tax')
  ) INTO output_count, invalid_count
  FROM jsonb_array_elements(
    CASE WHEN jsonb_typeof(document->'lines') = 'array' THEN document->'lines' ELSE '[]'::jsonb END
  ) entry
  LEFT JOIN LATERAL (
    SELECT sum(quantity) quantity, sum(amount::numeric) amount, sum(tax::numeric) tax
    FROM "SalesInvoiceAllocation"
    WHERE ("workspaceId", "projectId", "invoiceId") = (workspace_id, project_id, invoice_id)
      AND "invoiceLineId"::text = lower(coalesce(entry->>'positionId', entry->>'lineId'))
  ) actual ON true
  WHERE invoice_line_id IS NULL OR lower(coalesce(entry->>'positionId', entry->>'lineId')) = invoice_line_id::text;

  IF output_count = 0 OR invalid_count > 0 THEN
    RAISE EXCEPTION 'Invoice position allocations are incomplete' USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE FUNCTION check_sales_invoice_allocation_total() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM sales_invoice_assert_output_allocations(
    NEW."workspaceId", NEW."projectId", NEW."invoiceId", NEW."invoiceLineId"
  );
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER sales_invoice_allocation_total AFTER INSERT ON "SalesInvoiceAllocation"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_sales_invoice_allocation_total();

CREATE FUNCTION check_sales_invoice_issue_total() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM sales_invoice_assert_output_allocations(NEW."workspaceId", NEW."projectId", NEW.id, NULL);
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER sales_invoice_issue_total AFTER INSERT ON "FinanceIssuedInvoice"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."deliveryId" IS NULL)
  EXECUTE FUNCTION check_sales_invoice_issue_total();

-- Historical proof only. Reproduce the original nonnegative per-position
-- half-even calculation in exact decimal arithmetic without updating money.
CREATE FUNCTION sales_invoice_legacy_half_even(value numeric, decimals integer) RETURNS numeric
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN mod(value * 10::numeric ^ decimals, 1) = 0.5
      AND mod(trunc(value * 10::numeric ^ decimals), 2) = 0
    THEN trunc(value, decimals)
    ELSE round(value, decimals)
  END;
$$;

CREATE FUNCTION sales_invoice_legacy_unit_net(value text, decimals integer) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
DECLARE
  input text := btrim(value);
  plain text;
BEGIN
  IF input ~ '^[0-9]{1,90}$' THEN
    RETURN input::numeric;
  ELSIF input ~ '^[0-9]{1,90}[.,][0-9]{1,6}$' THEN
    plain := replace(input, ',', '.');
  ELSIF input ~ '^[0-9]{1,3}(,[0-9]{3})+\.[0-9]{1,6}$' THEN
    plain := replace(input, ',', '');
  ELSIF input ~ '^[0-9]{1,3}(\.[0-9]{3})+,[0-9]{1,6}$' THEN
    plain := replace(replace(input, '.', ''), ',', '.');
  ELSIF input ~ '^[0-9]{1,3}(,[0-9]{3}){2,}$' THEN
    RETURN replace(input, ',', '')::numeric;
  ELSIF input ~ '^[0-9]{1,3}(\.[0-9]{3}){2,}$' THEN
    RETURN replace(input, '.', '')::numeric;
  ELSE
    RETURN NULL;
  END IF;
  IF length(split_part(plain, '.', 2)) > decimals
    OR (decimals > 2 AND input ~ '^[0-9]{1,3}(\.[0-9]{3})*,[0-9]{3}$') THEN
    RETURN NULL;
  END IF;
  RETURN sales_invoice_checked_decimal(plain);
END;
$$;

-- Runs under the migration role in the supplied scope. An existing complete
-- mapping or finding is terminal and does not change on repeated execution.
CREATE FUNCTION sales_backfill_legacy_invoice_sources(workspace_id uuid, project_id uuid)
RETURNS integer LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  issued "FinanceIssuedInvoice"%ROWTYPE;
  delivery "FinanceDelivery"%ROWTYPE;
  sold "FinanceSaleLine"%ROWTYPE;
  output_position jsonb;
  source_position jsonb;
  source_revision integer;
  source_unit text;
  source_currency text;
  source_count integer;
  line_id uuid;
  decimals integer;
  quantity_value numeric;
  unit_net_value numeric;
  amount_value numeric;
  tax_value numeric;
  total_value numeric;
  verified integer := 0;
BEGIN
  IF nullif(current_setting('app.workspace_id', true), '')::uuid IS DISTINCT FROM workspace_id
    OR nullif(current_setting('app.project_id', true), '')::uuid IS DISTINCT FROM project_id THEN
    RAISE EXCEPTION 'Invoice source backfill requires the target project scope';
  END IF;
  FOR issued IN
    SELECT invoice.* FROM "FinanceIssuedInvoice" invoice
    WHERE (invoice."workspaceId", invoice."projectId") = (workspace_id, project_id)
      AND invoice."deliveryId" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM "SalesInvoiceAllocation" allocation
        WHERE (allocation."workspaceId", allocation."projectId", allocation."invoiceId")
          = (workspace_id, project_id, invoice.id)
      )
      AND NOT EXISTS (
        SELECT 1 FROM "SalesInvoiceSourceFinding" finding
        WHERE (finding."workspaceId", finding."projectId", finding."invoiceId")
          = (workspace_id, project_id, invoice.id)
      )
    ORDER BY invoice.id
  LOOP
    BEGIN
      SELECT * INTO delivery FROM "FinanceDelivery"
        WHERE ("workspaceId", "projectId", id) = (workspace_id, project_id, issued."deliveryId");
      SELECT coalesce(sale."releaseSnapshot"->>'currency', offer.snapshot->>'currency')
        INTO source_currency
      FROM "FinanceSaleOrder" sale LEFT JOIN "FinanceSaleOffer" offer
        ON (offer."workspaceId", offer."projectId", offer.id) = (workspace_id, project_id, sale."offerId")
      WHERE (sale."workspaceId", sale."projectId", sale.id) = (workspace_id, project_id, delivery."orderId");

      decimals := CASE issued.snapshot->>'currency'
        WHEN 'EUR' THEN 2 WHEN 'USD' THEN 2 WHEN 'GBP' THEN 2 WHEN 'CHF' THEN 2 WHEN 'USDC' THEN 6 END;
      IF delivery.id IS NULL OR decimals IS NULL
        OR source_currency IS DISTINCT FROM issued.snapshot->>'currency'
        OR (issued.snapshot->>'deliveryId' IS NOT NULL
            AND lower(issued.snapshot->>'deliveryId') <> delivery.id::text)
        OR (issued.snapshot->>'orderId' IS NOT NULL
            AND lower(issued.snapshot->>'orderId') <> delivery."orderId"::text)
        OR (delivery."orderRevision" IS NOT NULL AND issued.snapshot->>'orderRevision' IS NOT NULL
            AND issued.snapshot->>'orderRevision' <> delivery."orderRevision"::text)
        OR jsonb_typeof(issued.snapshot->'lines') IS DISTINCT FROM 'array'
        OR jsonb_typeof(delivery.lines) IS DISTINCT FROM 'array'
        OR EXISTS (
          SELECT 1 FROM "SalesDeliverySource" source
          WHERE (source."workspaceId", source."projectId", source."deliveryId")
            = (workspace_id, project_id, delivery.id)
        ) THEN
        RAISE EXCEPTION 'Unverified historical invoice header' USING ERRCODE = '23514';
      END IF;
      IF jsonb_array_length(issued.snapshot->'lines') NOT BETWEEN 1 AND 100
        OR jsonb_array_length(issued.snapshot->'lines') <> jsonb_array_length(delivery.lines) THEN
        RAISE EXCEPTION 'Unverified historical invoice positions' USING ERRCODE = '23514';
      END IF;

      total_value := 0;
      FOR output_position IN SELECT jsonb_array_elements(issued.snapshot->'lines') LOOP
        IF NOT coalesce((output_position->>'lineId') ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$', false) THEN
          RAISE EXCEPTION 'Historical position has no explicit UUID' USING ERRCODE = '23514';
        END IF;
        line_id := (output_position->>'lineId')::uuid;
        SELECT * INTO sold FROM "FinanceSaleLine" line
          WHERE (line."workspaceId", line."projectId", line."orderId", line.id)
            = (workspace_id, project_id, delivery."orderId", line_id);

        SELECT count(*), jsonb_agg(entry_snapshot)->0, min(revision)
          INTO source_count, source_position, source_revision
        FROM sales_invoice_delivery_position(workspace_id, project_id, delivery.id, delivery."orderId", line_id);

        quantity_value := sales_invoice_checked_decimal(output_position->>'quantity');
        unit_net_value := sales_invoice_legacy_unit_net(output_position->>'unitNet', decimals);
        amount_value := sales_invoice_checked_decimal(output_position->>'amount');
        tax_value := sales_invoice_checked_decimal(output_position->>'tax');
        IF sold.id IS NULL OR source_count <> 1 OR quantity_value IS NULL
          OR quantity_value <= 0 OR quantity_value > 1000000
          OR quantity_value IS DISTINCT FROM sales_invoice_checked_decimal(source_position->>'quantity')
          OR unit_net_value IS NULL OR unit_net_value <= 0
          OR unit_net_value IS DISTINCT FROM sales_invoice_legacy_unit_net(sold."unitNet", decimals)
          OR output_position->>'taxBasisPoints' IS DISTINCT FROM sold."taxBasisPoints"::text
          OR amount_value IS DISTINCT FROM sales_invoice_legacy_half_even(unit_net_value * quantity_value, decimals)
          OR tax_value IS DISTINCT FROM sales_invoice_legacy_half_even(amount_value * sold."taxBasisPoints" / 10000, decimals) THEN
          RAISE EXCEPTION 'Historical source quantity or value differs' USING ERRCODE = '23514';
        END IF;

        source_unit := coalesce(
          output_position->>'unitCode', output_position#>>'{unitSnapshot,unitCode}',
          source_position->>'unit', source_position->>'unitCode', source_position#>>'{unitSnapshot,unitCode}',
          sold."unitSnapshot"->>'unitCode'
        );
        INSERT INTO "SalesInvoiceAllocation" (
          "workspaceId", "projectId", "invoiceId", "invoiceLineId", "orderId", "orderLineId",
          "deliveryId", quantity, "unitCode", "orderRevision", amount, tax
        ) VALUES (
          workspace_id, project_id, issued.id, line_id, delivery."orderId", line_id, delivery.id,
          quantity_value, source_unit, source_revision, output_position->>'amount', output_position->>'tax'
        );
        total_value := total_value + amount_value + tax_value;
      END LOOP;

      IF total_value IS DISTINCT FROM sales_invoice_checked_decimal(issued.snapshot->>'total') THEN
        RAISE EXCEPTION 'Historical invoice total differs' USING ERRCODE = '23514';
      END IF;
      verified := verified + 1;
    EXCEPTION
      WHEN check_violation OR unique_violation THEN
        -- The block rolls back every inserted allocation for this document.
        INSERT INTO "SalesInvoiceSourceFinding" ("workspaceId", "projectId", "invoiceId", reason)
        VALUES (workspace_id, project_id, issued.id, 'historical_source_uncertain');
    END;
  END LOOP;
  RETURN verified;
END;
$$;
REVOKE ALL ON FUNCTION sales_backfill_legacy_invoice_sources(uuid, uuid) FROM PUBLIC;

-- Limit the owner-only enumeration to this DDL transaction, then restore
-- forced RLS before matching every Sales source within its recorded scope.
ALTER TABLE "FinanceIssuedInvoice" NO FORCE ROW LEVEL SECURITY;
CREATE TEMP TABLE sales_invoice_backfill_scopes ON COMMIT DROP AS
SELECT DISTINCT "workspaceId", "projectId" FROM "FinanceIssuedInvoice" WHERE "deliveryId" IS NOT NULL;
ALTER TABLE "FinanceIssuedInvoice" FORCE ROW LEVEL SECURITY;
DO $$
DECLARE
  scope record;
BEGIN
  FOR scope IN SELECT * FROM sales_invoice_backfill_scopes ORDER BY "workspaceId", "projectId" LOOP
    PERFORM set_config('app.workspace_id', scope."workspaceId"::text, true);
    PERFORM set_config('app.project_id', scope."projectId"::text, true);
    PERFORM sales_backfill_legacy_invoice_sources(scope."workspaceId", scope."projectId");
    -- Execute the deferred check in the invoice's scope before switching.
    SET CONSTRAINTS sales_invoice_allocation_total IMMEDIATE;
    SET CONSTRAINTS sales_invoice_allocation_total DEFERRED;
  END LOOP;
END;
$$;

COMMIT;
