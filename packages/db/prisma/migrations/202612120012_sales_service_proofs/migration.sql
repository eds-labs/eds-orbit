BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceSaleLine"
  ADD COLUMN performed numeric(16, 6) NOT NULL DEFAULT 0,
  ADD CONSTRAINT sales_line_performed_balance CHECK (
    performed >= 0 AND
    reserved + delivered + canceled + performed <= quantity AND
    (performed = 0 OR ("itemId" IS NULL AND "setSnapshot" IS NULL AND delivered = 0 AND reserved = 0))
  );

CREATE TABLE "SalesServiceProof" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "orderLineId" uuid NOT NULL,
  "orderRevision" integer NOT NULL CHECK ("orderRevision" > 0),
  quantity numeric(16, 6) NOT NULL CHECK (quantity > 0),
  "unitCode" text NOT NULL CHECK (length(btrim("unitCode")) BETWEEN 1 AND 160),
  "performedOn" date NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" text NOT NULL,
  CONSTRAINT sales_service_proof_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT sales_service_proof_request_key UNIQUE ("projectId", "requestId"),
  CONSTRAINT sales_service_proof_line_fk FOREIGN KEY ("workspaceId", "projectId", "orderId", "orderLineId")
    REFERENCES "FinanceSaleLine" ("workspaceId", "projectId", "orderId", id)
);

CREATE INDEX sales_service_proof_order_idx ON "SalesServiceProof" ("projectId", "orderId", "performedOn" DESC, id);
ALTER TABLE "SalesServiceProof" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesServiceProof" FORCE ROW LEVEL SECURITY;
CREATE POLICY sales_service_proof_scope ON "SalesServiceProof"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

CREATE FUNCTION sales_service_check_line_counter() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.performed IS NOT DISTINCT FROM OLD.performed THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.performed <> (
    SELECT coalesce(sum(proof.quantity), 0)
    FROM "SalesServiceProof" proof
    WHERE (proof."workspaceId", proof."projectId", proof."orderId", proof."orderLineId") =
      (NEW."workspaceId", NEW."projectId", NEW."orderId", NEW.id)
  ) THEN
    RAISE EXCEPTION 'Service quantity must match immutable proofs' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER sales_service_line_counter
  BEFORE INSERT OR UPDATE OF performed ON "FinanceSaleLine"
  FOR EACH ROW EXECUTE FUNCTION sales_service_check_line_counter();

CREATE FUNCTION sales_service_apply_proof() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId"::text || ':' || NEW."projectId"::text, 0));
  IF NEW."performedOn" > (statement_timestamp() AT TIME ZONE 'UTC')::date OR NOT EXISTS (
    SELECT 1 FROM "FinanceSaleOrder" sale
    WHERE (sale."workspaceId", sale."projectId", sale.id) = (NEW."workspaceId", NEW."projectId", NEW."orderId")
      AND sale.status = 'open' AND NOT sale."directFulfillment"
      AND (sale."releaseVersion" IS NOT NULL OR sale."offerId" IS NOT NULL)
      AND NEW."orderRevision" = coalesce(
        (SELECT max(revision.revision) FROM "SalesOrderRevision" revision
         WHERE (revision."workspaceId", revision."projectId", revision."orderId") =
               (NEW."workspaceId", NEW."projectId", NEW."orderId")),
        sale."releaseVersion", 1
      )
  ) THEN
    RAISE EXCEPTION 'Service proof does not match an active order revision' USING ERRCODE = '23514';
  END IF;

  UPDATE "FinanceSaleLine"
    SET performed = performed + NEW.quantity
    WHERE ("workspaceId", "projectId", "orderId", id) =
      (NEW."workspaceId", NEW."projectId", NEW."orderId", NEW."orderLineId")
      AND "itemId" IS NULL AND "setSnapshot" IS NULL AND delivered = 0 AND reserved = 0
      AND ("unitSnapshot" IS NULL OR (
        "unitSnapshot"->>'unitCode' = NEW."unitCode" AND "unitSnapshot"->>'baseQuantity' IS NULL
      ))
      AND performed + canceled + NEW.quantity <= quantity;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Service quantity or unit unavailable on order position' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER sales_service_proof_apply
  AFTER INSERT ON "SalesServiceProof"
  FOR EACH ROW EXECUTE FUNCTION sales_service_apply_proof();

ALTER TABLE "SalesInvoiceDraft"
  ALTER COLUMN "deliveryId" DROP NOT NULL,
  ADD COLUMN "serviceProofId" uuid,
  ADD CONSTRAINT sales_invoice_draft_proof_fk FOREIGN KEY ("workspaceId", "projectId", "serviceProofId")
    REFERENCES "SalesServiceProof" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT sales_invoice_draft_one_source_check CHECK (
    num_nonnulls("deliveryId", "serviceProofId") = 1 AND
    ("serviceProofId" IS NULL OR snapshot#>>'{serviceProof,id}' IS NOT DISTINCT FROM "serviceProofId"::text)
  );

CREATE OR REPLACE FUNCTION sales_invoice_draft_check_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status <> 'draft' OR NEW.version::bigint <> OLD.version::bigint + 1 THEN
    RAISE EXCEPTION 'Invalid invoice draft transition' USING ERRCODE = '23514';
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
    )
  ) THEN
    RAISE EXCEPTION 'Issued invoice does not match the retained draft' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE "SalesInvoiceAllocation"
  ADD COLUMN "serviceProofId" uuid,
  ADD CONSTRAINT sales_invoice_allocation_proof_fk FOREIGN KEY ("workspaceId", "projectId", "serviceProofId")
    REFERENCES "SalesServiceProof" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT sales_invoice_allocation_source_kind CHECK (
    "deliveryId" IS NULL OR "serviceProofId" IS NULL
  );

CREATE INDEX sales_invoice_allocation_proof_idx
  ON "SalesInvoiceAllocation" ("projectId", "serviceProofId") WHERE "serviceProofId" IS NOT NULL;

CREATE FUNCTION sales_invoice_check_service_proof() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  expected text;
  proof "SalesServiceProof"%ROWTYPE;
BEGIN
  SELECT invoice.snapshot#>>'{serviceProof,id}' INTO expected
  FROM "FinanceIssuedInvoice" invoice
  WHERE (invoice."workspaceId", invoice."projectId", invoice.id) =
        (NEW."workspaceId", NEW."projectId", NEW."invoiceId");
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

CREATE TRIGGER sales_invoice_allocation_service_check
  BEFORE INSERT ON "SalesInvoiceAllocation"
  FOR EACH ROW EXECUTE FUNCTION sales_invoice_check_service_proof();

GRANT SELECT, INSERT ON "SalesServiceProof" TO orbit_app;

COMMIT;
