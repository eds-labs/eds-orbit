BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceStockItem"
  ADD COLUMN "inspectionOnHand" integer NOT NULL DEFAULT 0
    CHECK ("inspectionOnHand" >= 0);

ALTER TABLE "FinanceStockMovement"
  ADD COLUMN "inspectionDelta" integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT inventory_inspection_movement_balanced CHECK (
    CASE kind
      WHEN 'return_inspection_receipt' THEN delta = 0 AND "inspectionDelta" > 0
      WHEN 'return_inspection_restock' THEN delta > 0 AND "inspectionDelta" = -delta
      WHEN 'return_inspection_disposal' THEN delta = 0 AND "inspectionDelta" < 0
      ELSE "inspectionDelta" = 0
    END
  );

ALTER TABLE "LogisticsReturnReceipt"
  ADD COLUMN "inspectionManaged" boolean NOT NULL DEFAULT false;

ALTER TABLE "LogisticsReturnReceiptLine"
  ADD COLUMN "stockComponents" jsonb CHECK (jsonb_typeof("stockComponents") = 'array');

CREATE OR REPLACE FUNCTION logistics_return_limit_claim() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  outbound_quantity bigint;
  already_promised bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId"::text || ':' || NEW."projectId"::text, 0));

  SELECT sum((position->>'quantity')::bigint) INTO outbound_quantity
  FROM "FinanceReturnCase" request
  JOIN "FinanceShipment" origin
    ON (origin."workspaceId", origin."projectId", origin.id) =
       (request."workspaceId", request."projectId", request."originShipmentId")
  CROSS JOIN LATERAL jsonb_array_elements(origin.lines) AS position
  WHERE (request."workspaceId", request."projectId", request.id, origin.id) =
        (NEW."workspaceId", NEW."projectId", NEW."returnCaseId", NEW."originShipmentId")
    AND (request."lineMode" = 'position'
         OR (request."lineMode" = 'legacy' AND request."receivedAt" IS NULL
             AND NEW.quantity = NEW."originalQuantity"))
    AND origin."originShipmentId" IS NULL
    AND lower(position->>'lineId') = NEW."lineId"::text;

  SELECT coalesce(sum(prior.quantity), 0) INTO already_promised
  FROM "LogisticsReturnLine" prior
  WHERE (prior."workspaceId", prior."projectId", prior."originShipmentId", prior."lineId") =
        (NEW."workspaceId", NEW."projectId", NEW."originShipmentId", NEW."lineId");

  IF outbound_quantity IS DISTINCT FROM NEW."originalQuantity"::bigint
     OR already_promised + NEW.quantity > outbound_quantity THEN
    RAISE EXCEPTION 'Return quantity exceeds the outbound shipment position' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION logistics_return_limit_receipt() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  promised integer;
  already_received bigint;
  managed boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId"::text || ':' || NEW."projectId"::text, 0));

  SELECT "inspectionManaged" INTO managed
  FROM "LogisticsReturnReceipt"
  WHERE ("workspaceId", "projectId", "returnCaseId", id) =
        (NEW."workspaceId", NEW."projectId", NEW."returnCaseId", NEW."receiptId");

  IF managed IS NULL OR managed <> (NEW."stockComponents" IS NOT NULL) THEN
    RAISE EXCEPTION 'Inspection receipt position must retain its stock components' USING ERRCODE = '23514';
  END IF;

  SELECT line.quantity INTO promised
  FROM "LogisticsReturnLine" line
  WHERE (line."workspaceId", line."projectId", line."returnCaseId", line.id) =
        (NEW."workspaceId", NEW."projectId", NEW."returnCaseId", NEW."returnLineId");

  SELECT coalesce(sum(prior.quantity), 0) INTO already_received
  FROM "LogisticsReturnReceiptLine" prior
  WHERE (prior."workspaceId", prior."projectId", prior."returnLineId") =
        (NEW."workspaceId", NEW."projectId", NEW."returnLineId");

  IF promised IS NULL OR already_received + NEW.quantity > promised THEN
    RAISE EXCEPTION 'Receipt quantity exceeds the promised return position' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TABLE "LogisticsReturnDisposition" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "returnCaseId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
  "decidedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "decidedBy" text NOT NULL,
  CONSTRAINT logistics_return_disposition_scope_key UNIQUE ("workspaceId", "projectId", "returnCaseId", id),
  CONSTRAINT logistics_return_disposition_request_key UNIQUE ("projectId", "requestId"),
  CONSTRAINT logistics_return_disposition_case_fk FOREIGN KEY ("workspaceId", "projectId", "returnCaseId")
    REFERENCES "FinanceReturnCase" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

CREATE INDEX logistics_return_disposition_case_idx
  ON "LogisticsReturnDisposition" ("workspaceId", "projectId", "returnCaseId", "decidedAt");

CREATE TABLE "LogisticsReturnDispositionLine" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "returnCaseId" uuid NOT NULL,
  "dispositionId" uuid NOT NULL,
  "receiptId" uuid NOT NULL,
  "returnLineId" uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  result text NOT NULL CHECK (result IN ('good', 'defective')),
  decision text NOT NULL CHECK (decision IN ('restock', 'keep_blocked', 'dispose')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
  CONSTRAINT logistics_return_restock_requires_good CHECK (decision <> 'restock' OR result = 'good'),
  CONSTRAINT logistics_return_disposition_line_case_fk FOREIGN KEY ("workspaceId", "projectId", "returnCaseId", "dispositionId")
    REFERENCES "LogisticsReturnDisposition" ("workspaceId", "projectId", "returnCaseId", id) ON DELETE CASCADE,
  CONSTRAINT logistics_return_disposition_line_receipt_scope_fk FOREIGN KEY ("workspaceId", "projectId", "returnCaseId", "receiptId")
    REFERENCES "LogisticsReturnReceipt" ("workspaceId", "projectId", "returnCaseId", id) ON DELETE CASCADE,
  CONSTRAINT logistics_return_disposition_line_receipt_item_fk FOREIGN KEY ("receiptId", "returnLineId")
    REFERENCES "LogisticsReturnReceiptLine" ("receiptId", "returnLineId") ON DELETE CASCADE
);

CREATE INDEX logistics_return_disposition_line_case_idx
  ON "LogisticsReturnDispositionLine" ("workspaceId", "projectId", "returnCaseId", "dispositionId");
CREATE INDEX logistics_return_disposition_line_receipt_idx
  ON "LogisticsReturnDispositionLine" ("receiptId", "returnLineId");

DO $policies$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['LogisticsReturnDisposition', 'LogisticsReturnDispositionLine'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', target);
    EXECUTE format($policy$
      CREATE POLICY tenant ON %I USING (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      )
    $policy$, target);
  END LOOP;
END;
$policies$;

CREATE FUNCTION logistics_return_limit_disposition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  received integer;
  already_decided bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId"::text || ':' || NEW."projectId"::text, 0));

  SELECT position.quantity INTO received
  FROM "LogisticsReturnReceipt" receipt
  JOIN "LogisticsReturnReceiptLine" position
    ON (position."workspaceId", position."projectId", position."returnCaseId", position."receiptId") =
       (receipt."workspaceId", receipt."projectId", receipt."returnCaseId", receipt.id)
  WHERE (receipt."workspaceId", receipt."projectId", receipt."returnCaseId", receipt.id, position."returnLineId") =
        (NEW."workspaceId", NEW."projectId", NEW."returnCaseId", NEW."receiptId", NEW."returnLineId")
    AND receipt."inspectionManaged";

  SELECT coalesce(sum(prior.quantity), 0) INTO already_decided
  FROM "LogisticsReturnDispositionLine" prior
  WHERE (prior."workspaceId", prior."projectId", prior."returnCaseId", prior."receiptId", prior."returnLineId") =
        (NEW."workspaceId", NEW."projectId", NEW."returnCaseId", NEW."receiptId", NEW."returnLineId");

  IF received IS NULL OR already_decided + NEW.quantity > received THEN
    RAISE EXCEPTION 'Disposition exceeds the managed physical receipt position' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER logistics_return_limit_disposition
  BEFORE INSERT ON "LogisticsReturnDispositionLine"
  FOR EACH ROW EXECUTE FUNCTION logistics_return_limit_disposition();

GRANT SELECT, INSERT ON "LogisticsReturnDisposition", "LogisticsReturnDispositionLine" TO orbit_app;

COMMIT;
