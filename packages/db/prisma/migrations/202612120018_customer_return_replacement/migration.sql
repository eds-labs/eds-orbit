BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceSaleOrder"
  ADD COLUMN "noChargeReplacement" boolean NOT NULL DEFAULT false;

ALTER TABLE "LogisticsReturnDispositionLine"
  ADD CONSTRAINT logistics_return_disposition_line_scope_key UNIQUE ("workspaceId", "projectId", "returnCaseId", id);

CREATE TABLE "LogisticsReturnReplacement" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "returnCaseId" uuid NOT NULL,
  "dispositionLineId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
  "originalDeliveryId" uuid NOT NULL,
  "originalOrderId" uuid NOT NULL,
  "originalOrderLineId" uuid NOT NULL,
  "originalOrderRevision" integer NOT NULL CHECK ("originalOrderRevision" > 0),
  "replacementOrderId" uuid NOT NULL,
  "replacementOrderLineId" uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
  "unitCode" text,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
  resolution text NOT NULL CHECK (resolution IN ('replacement_only', 'replacement_and_correction')),
  "approvedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "approvedBy" text NOT NULL,
  CONSTRAINT logistics_replacement_distinct_order CHECK ("originalOrderId" <> "replacementOrderId"),
  CONSTRAINT logistics_replacement_request_key UNIQUE ("projectId", "requestId"),
  CONSTRAINT logistics_replacement_order_key UNIQUE ("projectId", "replacementOrderId"),
  CONSTRAINT logistics_replacement_order_line_key UNIQUE ("projectId", "replacementOrderLineId"),
  CONSTRAINT logistics_replacement_case_fk FOREIGN KEY ("workspaceId", "projectId", "returnCaseId")
    REFERENCES "FinanceReturnCase" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT logistics_replacement_inspection_fk FOREIGN KEY ("workspaceId", "projectId", "returnCaseId", "dispositionLineId")
    REFERENCES "LogisticsReturnDispositionLine" ("workspaceId", "projectId", "returnCaseId", id) ON DELETE CASCADE,
  CONSTRAINT logistics_replacement_delivery_fk FOREIGN KEY ("workspaceId", "projectId", "originalDeliveryId")
    REFERENCES "FinanceDelivery" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT logistics_replacement_source_line_fk FOREIGN KEY ("workspaceId", "projectId", "originalOrderId", "originalOrderLineId")
    REFERENCES "FinanceSaleLine" ("workspaceId", "projectId", "orderId", id) ON DELETE CASCADE,
  CONSTRAINT logistics_replacement_order_fk FOREIGN KEY ("workspaceId", "projectId", "replacementOrderId")
    REFERENCES "FinanceSaleOrder" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT logistics_replacement_order_line_fk FOREIGN KEY ("workspaceId", "projectId", "replacementOrderId", "replacementOrderLineId")
    REFERENCES "FinanceSaleLine" ("workspaceId", "projectId", "orderId", id) ON DELETE CASCADE
);

CREATE INDEX logistics_replacement_case_idx
  ON "LogisticsReturnReplacement" ("workspaceId", "projectId", "returnCaseId", "approvedAt");
CREATE INDEX logistics_replacement_inspection_idx
  ON "LogisticsReturnReplacement" ("workspaceId", "projectId", "dispositionLineId");
CREATE INDEX logistics_replacement_source_idx
  ON "LogisticsReturnReplacement" ("workspaceId", "projectId", "originalDeliveryId", "originalOrderLineId");
CREATE INDEX logistics_replacement_original_order_idx
  ON "LogisticsReturnReplacement" ("workspaceId", "projectId", "originalOrderId");

ALTER TABLE "LogisticsReturnReplacement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LogisticsReturnReplacement" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "LogisticsReturnReplacement" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);

CREATE FUNCTION logistics_limit_customer_replacement() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  inspected integer;
  approved bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId"::text || ':' || NEW."projectId"::text, 0));

  SELECT inspected_line.quantity INTO inspected
  FROM "FinanceReturnCase" return_case
  JOIN "FinanceShipment" outbound ON
    (outbound."workspaceId", outbound."projectId", outbound.id) =
    (return_case."workspaceId", return_case."projectId", return_case."originShipmentId")
  JOIN "LogisticsReturnDispositionLine" inspected_line ON
    (inspected_line."workspaceId", inspected_line."projectId", inspected_line."returnCaseId") =
    (return_case."workspaceId", return_case."projectId", return_case.id)
  JOIN "LogisticsReturnLine" original ON
    (original."workspaceId", original."projectId", original."returnCaseId", original.id) =
    (inspected_line."workspaceId", inspected_line."projectId", inspected_line."returnCaseId", inspected_line."returnLineId")
  JOIN "FinanceDelivery" delivery ON
    (delivery."workspaceId", delivery."projectId", delivery.id) =
    (outbound."workspaceId", outbound."projectId", outbound."deliveryId")
  LEFT JOIN "SalesDeliverySource" delivery_source ON
    (delivery_source."workspaceId", delivery_source."projectId", delivery_source."deliveryId", delivery_source."orderId") =
    (delivery."workspaceId", delivery."projectId", delivery.id, NEW."originalOrderId")
  JOIN "FinanceSaleOrder" original_order ON
    (original_order."workspaceId", original_order."projectId", original_order.id) =
    (return_case."workspaceId", return_case."projectId", NEW."originalOrderId")
  JOIN "FinanceSaleOrder" replacement ON
    (replacement."workspaceId", replacement."projectId", replacement.id) =
    (return_case."workspaceId", return_case."projectId", NEW."replacementOrderId")
  JOIN "FinanceSaleLine" replacement_line ON
    (replacement_line."workspaceId", replacement_line."projectId", replacement_line."orderId", replacement_line.id) =
    (replacement."workspaceId", replacement."projectId", replacement.id, NEW."replacementOrderLineId")
  WHERE (return_case."workspaceId", return_case."projectId", return_case.id, inspected_line.id) =
        (NEW."workspaceId", NEW."projectId", NEW."returnCaseId", NEW."dispositionLineId")
    AND outbound."originShipmentId" IS NULL AND outbound."bookingState" = 'booked'
    AND delivery.id = NEW."originalDeliveryId"
    AND (delivery."orderId" = NEW."originalOrderId" OR delivery_source."orderId" IS NOT NULL)
    AND NEW."originalOrderRevision" =
      CASE WHEN delivery_source."orderId" IS NULL THEN coalesce(delivery."orderRevision", original_order."releaseVersion", 1)
           ELSE coalesce(delivery_source."orderRevision", original_order."releaseVersion", 1) END
    AND original."lineId" = NEW."originalOrderLineId"
    AND replacement."noChargeReplacement"
    AND replacement_line.quantity = NEW.quantity
    AND replacement_line."unitNet" ~ '^0+([.]0+)?$'
    AND replacement_line."taxBasisPoints" = 0;

  SELECT coalesce(sum(prior.quantity), 0) INTO approved
  FROM "LogisticsReturnReplacement" prior
  WHERE (prior."workspaceId", prior."projectId", prior."dispositionLineId") =
        (NEW."workspaceId", NEW."projectId", NEW."dispositionLineId");

  IF inspected IS NULL OR approved + NEW.quantity > inspected THEN
    RAISE EXCEPTION 'Replacement exceeds or differs from its inspected original position' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER logistics_limit_customer_replacement
  BEFORE INSERT ON "LogisticsReturnReplacement"
  FOR EACH ROW EXECUTE FUNCTION logistics_limit_customer_replacement();

CREATE FUNCTION sales_retain_no_charge_replacement() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD."noChargeReplacement" AND NOT NEW."noChargeReplacement" THEN
    RAISE EXCEPTION 'A replacement order keeps its no-charge classification' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER sales_retain_no_charge_replacement
  BEFORE UPDATE OF "noChargeReplacement" ON "FinanceSaleOrder"
  FOR EACH ROW EXECUTE FUNCTION sales_retain_no_charge_replacement();

CREATE FUNCTION sales_reject_replacement_invoice_allocation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "FinanceSaleOrder" source
    WHERE (source."workspaceId", source."projectId", source.id) =
          (NEW."workspaceId", NEW."projectId", NEW."orderId")
      AND source."noChargeReplacement"
  ) THEN
    RAISE EXCEPTION 'A no-charge replacement cannot be allocated to an invoice' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER sales_reject_replacement_invoice_allocation
  BEFORE INSERT ON "SalesInvoiceAllocation"
  FOR EACH ROW EXECUTE FUNCTION sales_reject_replacement_invoice_allocation();

CREATE FUNCTION sales_reject_replacement_issued_invoice() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW."deliveryId" IS NOT NULL AND EXISTS (
    SELECT 1 FROM "FinanceDelivery" delivery
    JOIN "FinanceSaleOrder" source ON
      (source."workspaceId", source."projectId", source.id) =
      (delivery."workspaceId", delivery."projectId", delivery."orderId")
    WHERE (delivery."workspaceId", delivery."projectId", delivery.id) =
          (NEW."workspaceId", NEW."projectId", NEW."deliveryId")
      AND source."noChargeReplacement"
    UNION ALL
    SELECT 1 FROM "SalesDeliverySource" delivery_source
    JOIN "FinanceSaleOrder" source ON
      (source."workspaceId", source."projectId", source.id) =
      (delivery_source."workspaceId", delivery_source."projectId", delivery_source."orderId")
    WHERE (delivery_source."workspaceId", delivery_source."projectId", delivery_source."deliveryId") =
          (NEW."workspaceId", NEW."projectId", NEW."deliveryId")
      AND source."noChargeReplacement"
  ) THEN
    RAISE EXCEPTION 'A no-charge replacement delivery cannot be invoiced' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER sales_reject_replacement_issued_invoice
  BEFORE INSERT ON "FinanceIssuedInvoice"
  FOR EACH ROW EXECUTE FUNCTION sales_reject_replacement_issued_invoice();

GRANT SELECT, INSERT ON "LogisticsReturnReplacement" TO orbit_app;

COMMIT;
