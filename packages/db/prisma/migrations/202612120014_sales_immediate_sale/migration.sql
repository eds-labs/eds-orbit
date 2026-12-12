BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceSaleOrder"
  ADD COLUMN "immediateSale" boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT sales_immediate_order_scope_key UNIQUE ("workspaceId", "projectId", id);

CREATE FUNCTION sales_immediate_keep_order_kind() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW."immediateSale" IS DISTINCT FROM OLD."immediateSale" THEN
    RAISE EXCEPTION 'A Sales order cannot change its booking workflow' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER sales_immediate_order_kind
  BEFORE UPDATE OF "immediateSale" ON "FinanceSaleOrder"
  FOR EACH ROW EXECUTE FUNCTION sales_immediate_keep_order_kind();

CREATE TABLE "SalesImmediateSale" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
  "soldOn" date NOT NULL,
  "deliveryId" uuid,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT sales_immediate_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT sales_immediate_order_key UNIQUE ("projectId", "orderId"),
  CONSTRAINT sales_immediate_request_key UNIQUE ("projectId", "requestId"),
  CONSTRAINT sales_immediate_delivery_key UNIQUE ("projectId", "deliveryId"),
  CONSTRAINT sales_immediate_order_fk FOREIGN KEY ("workspaceId", "projectId", "orderId")
    REFERENCES "FinanceSaleOrder" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT sales_immediate_delivery_fk FOREIGN KEY ("workspaceId", "projectId", "deliveryId")
    REFERENCES "FinanceDelivery" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED
);

ALTER TABLE "SalesImmediateSale" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesImmediateSale" FORCE ROW LEVEL SECURITY;
CREATE POLICY sales_immediate_scope ON "SalesImmediateSale"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

CREATE FUNCTION sales_immediate_check_fulfilment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId"::text || ':' || NEW."projectId"::text, 0));
  IF NOT EXISTS (
    SELECT 1 FROM "FinanceSaleOrder" sale
    WHERE (sale."workspaceId", sale."projectId", sale.id) = (NEW."workspaceId", NEW."projectId", NEW."orderId")
      AND sale."immediateSale" AND NOT sale."directFulfillment" AND sale.status = 'closed'
  ) OR EXISTS (
    SELECT 1 FROM "FinanceSaleLine" line
    WHERE (line."workspaceId", line."projectId", line."orderId") = (NEW."workspaceId", NEW."projectId", NEW."orderId")
      AND (line.quantity <> line.delivered + line.performed OR line.canceled <> 0 OR line.reserved <> 0)
  ) OR (NEW."deliveryId" IS DISTINCT FROM (
    SELECT delivery.id FROM "FinanceDelivery" delivery
    WHERE (delivery."workspaceId", delivery."projectId", delivery."orderId") = (NEW."workspaceId", NEW."projectId", NEW."orderId")
      AND delivery."deliveredOn" = NEW."soldOn"
    ORDER BY delivery.id LIMIT 1
  )) OR EXISTS (
    SELECT 1 FROM "SalesServiceProof" proof
    WHERE (proof."workspaceId", proof."projectId", proof."orderId") = (NEW."workspaceId", NEW."projectId", NEW."orderId")
      AND proof."performedOn" <> NEW."soldOn"
  ) THEN
    RAISE EXCEPTION 'Direct sale requires its fully fulfilled order and source documents' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER sales_immediate_check_fulfilment
  BEFORE INSERT ON "SalesImmediateSale"
  FOR EACH ROW EXECUTE FUNCTION sales_immediate_check_fulfilment();

ALTER TABLE "SalesInvoiceDraft"
  DROP CONSTRAINT sales_invoice_draft_one_source_check,
  ADD COLUMN "immediateSaleId" uuid,
  ADD CONSTRAINT sales_invoice_draft_immediate_fk FOREIGN KEY ("workspaceId", "projectId", "immediateSaleId")
    REFERENCES "SalesImmediateSale" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT sales_invoice_draft_immediate_key UNIQUE ("projectId", "immediateSaleId"),
  ADD CONSTRAINT sales_invoice_draft_one_source_check CHECK (
    num_nonnulls("deliveryId", "serviceProofId", "immediateSaleId") = 1 AND
    ("serviceProofId" IS NULL OR snapshot#>>'{serviceProof,id}' IS NOT DISTINCT FROM "serviceProofId"::text) AND
    ("immediateSaleId" IS NULL OR snapshot#>>'{immediateSale,id}' IS NOT DISTINCT FROM "immediateSaleId"::text)
  );

CREATE OR REPLACE FUNCTION sales_invoice_draft_check_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status <> 'draft' OR NEW.version::bigint <> OLD.version::bigint + 1 THEN
    RAISE EXCEPTION 'Invalid invoice draft transition' USING ERRCODE = '23514';
  END IF;
  IF OLD."immediateSaleId" IS NOT NULL AND NEW.status <> 'issued' THEN
    RAISE EXCEPTION 'A direct sale invoice draft is fixed until issuance' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'issued' AND (
    NEW.snapshot IS DISTINCT FROM OLD.snapshot
    OR NOT EXISTS (
      SELECT 1 FROM "FinanceIssuedInvoice" issued
      WHERE (issued."workspaceId", issued."projectId", issued.id)
        = (NEW."workspaceId", NEW."projectId", NEW."issuedInvoiceId")
        AND issued."deliveryId" IS NULL
        AND issued.snapshot->>'draftId' = OLD.id::text
        AND issued.snapshot#>>'{serviceProof,id}' IS NOT DISTINCT FROM OLD."serviceProofId"::text
        AND issued.snapshot#>>'{immediateSale,id}' IS NOT DISTINCT FROM OLD."immediateSaleId"::text
    )
  ) THEN
    RAISE EXCEPTION 'Issued invoice does not match the retained draft' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION sales_invoice_check_service_proof() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  document jsonb;
  entry jsonb;
  expected text;
  source "SalesImmediateSale"%ROWTYPE;
  proof "SalesServiceProof"%ROWTYPE;
BEGIN
  SELECT invoice.snapshot INTO document FROM "FinanceIssuedInvoice" invoice
  WHERE (invoice."workspaceId", invoice."projectId", invoice.id) =
        (NEW."workspaceId", NEW."projectId", NEW."invoiceId");

  SELECT * INTO source FROM "SalesImmediateSale" sale
  WHERE (sale."workspaceId", sale."projectId", sale."orderId") =
        (NEW."workspaceId", NEW."projectId", NEW."orderId");
  IF document#>>'{immediateSale,id}' IS NOT NULL THEN
    IF NOT FOUND OR source.id::text IS DISTINCT FROM document#>>'{immediateSale,id}' OR NOT EXISTS (
      SELECT 1 FROM "SalesInvoiceDraft" draft
      WHERE (draft."workspaceId", draft."projectId", draft."immediateSaleId") =
            (NEW."workspaceId", NEW."projectId", source.id)
        AND draft.id::text = document->>'draftId'
    ) THEN
      RAISE EXCEPTION 'Invoice does not match its direct sale' USING ERRCODE = '23514';
    END IF;
    SELECT item INTO entry FROM jsonb_array_elements(document->'lines') item
    WHERE item->>'positionId' = NEW."invoiceLineId"::text;
    IF num_nonnulls(NEW."deliveryId", NEW."serviceProofId") <> 1
       OR (entry->>'deliveryId') IS DISTINCT FROM NEW."deliveryId"::text
       OR (NEW."deliveryId" IS NOT NULL AND source."deliveryId" IS DISTINCT FROM NEW."deliveryId") THEN
      RAISE EXCEPTION 'Invoice position does not match its direct sale source' USING ERRCODE = '23514';
    END IF;
    expected := entry->>'serviceProofId';
  ELSE
    IF FOUND THEN
      RAISE EXCEPTION 'Direct sale sources belong to their own invoice draft' USING ERRCODE = '23514';
    END IF;
    expected := document#>>'{serviceProof,id}';
  END IF;

  IF expected IS DISTINCT FROM NEW."serviceProofId"::text THEN
    RAISE EXCEPTION 'Invoice service proof does not match its snapshot' USING ERRCODE = '23514';
  END IF;
  IF NEW."serviceProofId" IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId"::text || ':' || NEW."projectId"::text, 0));
  SELECT * INTO proof FROM "SalesServiceProof"
  WHERE ("workspaceId", "projectId", id) = (NEW."workspaceId", NEW."projectId", NEW."serviceProofId");
  IF NOT FOUND OR proof."orderId" <> NEW."orderId" OR proof."orderLineId" <> NEW."orderLineId"
     OR proof."orderRevision" IS DISTINCT FROM NEW."orderRevision"
     OR proof."unitCode" IS DISTINCT FROM NEW."unitCode"
     OR proof.quantity < NEW.quantity + (
       SELECT coalesce(sum(allocation.quantity), 0)
       FROM "SalesInvoiceAllocation" allocation
       WHERE (allocation."workspaceId", allocation."projectId", allocation."serviceProofId") =
         (NEW."workspaceId", NEW."projectId", NEW."serviceProofId")
     ) THEN
    RAISE EXCEPTION 'Service proof identity or billable balance is invalid' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

GRANT SELECT, INSERT ON "SalesImmediateSale" TO orbit_app;

COMMIT;
