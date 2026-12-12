BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceReturnCase"
  ADD COLUMN "lineMode" text NOT NULL DEFAULT 'legacy' CHECK ("lineMode" IN ('legacy', 'position')),
  ADD CONSTRAINT logistics_return_scope_key UNIQUE ("workspaceId", "projectId", id),
  DROP CONSTRAINT "FinanceReturnCase_projectId_originShipmentId_key";

CREATE INDEX logistics_return_origin_idx
  ON "FinanceReturnCase" ("workspaceId", "projectId", "originShipmentId");

CREATE TABLE "LogisticsReturnLine" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "returnCaseId" uuid NOT NULL,
  "originShipmentId" uuid NOT NULL,
  "lineId" uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  "originalQuantity" integer NOT NULL CHECK ("originalQuantity" >= quantity),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
  handling text NOT NULL CHECK (handling IN ('inspect', 'replacement_requested', 'credit_requested')),
  "unitCode" text,
  description text NOT NULL,
  CONSTRAINT logistics_return_line_scope_key UNIQUE ("workspaceId", "projectId", "returnCaseId", id),
  CONSTRAINT logistics_return_line_position_key UNIQUE ("projectId", "returnCaseId", "lineId"),
  CONSTRAINT logistics_return_line_case_fk FOREIGN KEY ("workspaceId", "projectId", "returnCaseId")
    REFERENCES "FinanceReturnCase" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

CREATE INDEX logistics_return_line_origin_idx
  ON "LogisticsReturnLine" ("workspaceId", "projectId", "originShipmentId", "lineId");

CREATE TABLE "LogisticsReturnReceipt" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "returnCaseId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
  "receivedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "receivedBy" text NOT NULL,
  CONSTRAINT logistics_return_receipt_scope_key UNIQUE ("workspaceId", "projectId", "returnCaseId", id),
  CONSTRAINT logistics_return_receipt_request_key UNIQUE ("projectId", "requestId"),
  CONSTRAINT logistics_return_receipt_case_fk FOREIGN KEY ("workspaceId", "projectId", "returnCaseId")
    REFERENCES "FinanceReturnCase" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

CREATE INDEX logistics_return_receipt_case_idx
  ON "LogisticsReturnReceipt" ("workspaceId", "projectId", "returnCaseId", "receivedAt");

CREATE TABLE "LogisticsReturnReceiptLine" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "receiptId" uuid NOT NULL,
  "returnCaseId" uuid NOT NULL,
  "returnLineId" uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  CONSTRAINT logistics_return_receipt_line_pkey PRIMARY KEY ("receiptId", "returnLineId"),
  CONSTRAINT logistics_return_receipt_line_receipt_fk FOREIGN KEY ("workspaceId", "projectId", "returnCaseId", "receiptId")
    REFERENCES "LogisticsReturnReceipt" ("workspaceId", "projectId", "returnCaseId", id) ON DELETE CASCADE,
  CONSTRAINT logistics_return_receipt_line_position_fk FOREIGN KEY ("workspaceId", "projectId", "returnCaseId", "returnLineId")
    REFERENCES "LogisticsReturnLine" ("workspaceId", "projectId", "returnCaseId", id) ON DELETE CASCADE
);

CREATE INDEX logistics_return_receipt_line_origin_idx
  ON "LogisticsReturnReceiptLine" ("workspaceId", "projectId", "returnLineId");

DO $policies$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['LogisticsReturnLine', 'LogisticsReturnReceipt', 'LogisticsReturnReceiptLine'] LOOP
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

CREATE FUNCTION logistics_return_exclude_legacy_overlap() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId"::text || ':' || NEW."projectId"::text, 0));
  IF EXISTS (
    SELECT 1 FROM "FinanceReturnCase" prior
    WHERE (prior."workspaceId", prior."projectId", prior."originShipmentId") =
          (NEW."workspaceId", NEW."projectId", NEW."originShipmentId")
      AND (prior."lineMode" = 'legacy' OR NEW."lineMode" = 'legacy')
  ) THEN
    RAISE EXCEPTION 'A legacy whole-shipment return already consumes these shipment positions' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER logistics_return_exclude_legacy_overlap
  BEFORE INSERT ON "FinanceReturnCase"
  FOR EACH ROW EXECUTE FUNCTION logistics_return_exclude_legacy_overlap();

CREATE FUNCTION logistics_return_limit_claim() RETURNS trigger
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
    AND request."lineMode" = 'position'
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

CREATE TRIGGER logistics_return_limit_claim
  BEFORE INSERT ON "LogisticsReturnLine"
  FOR EACH ROW EXECUTE FUNCTION logistics_return_limit_claim();

CREATE FUNCTION logistics_return_limit_receipt() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  promised integer;
  already_received bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId"::text || ':' || NEW."projectId"::text, 0));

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

CREATE TRIGGER logistics_return_limit_receipt
  BEFORE INSERT ON "LogisticsReturnReceiptLine"
  FOR EACH ROW EXECUTE FUNCTION logistics_return_limit_receipt();

GRANT SELECT, INSERT ON "LogisticsReturnLine", "LogisticsReturnReceipt", "LogisticsReturnReceiptLine" TO orbit_app;

COMMIT;
