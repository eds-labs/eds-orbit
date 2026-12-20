BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceShipment"
  DROP CONSTRAINT "FinanceShipment_manual_dispatch_check",
  ADD CONSTRAINT "FinanceShipment_manual_dispatch_check"
    CHECK ("bookingState" NOT IN ('managed_pending', 'managed_dispatched', 'pickup_pending', 'pickup_completed') OR (
      "bookingId" IS NULL AND "leaseToken" IS NULL AND "leaseUntil" IS NULL
      AND CASE WHEN "bookingState" = 'managed_dispatched' THEN
        ("costMinor" IS NULL AND currency IS NULL) OR
        ("costMinor" IS NOT NULL AND "costMinor" >= 0 AND currency IS NOT NULL
          AND currency COLLATE "C" ~ '^[A-Z]{3}$')
      ELSE "costMinor" IS NULL AND currency IS NULL
      END
      AND CASE WHEN "bookingState" IN ('pickup_pending', 'pickup_completed') THEN
        "originShipmentId" IS NULL AND carrier = '' AND "trackingNumber" IS NULL AND "labelFileId" IS NULL
      ELSE length(btrim(carrier)) > 0
      END
    ));

-- Carrier invoices and operational charges are retained separately from quoted tariffs.
CREATE FUNCTION logistics_preserve_settled_shipping_cost()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (OLD."costMinor" IS NOT NULL OR OLD.currency IS NOT NULL
      OR OLD."bookingState" IN ('booked', 'managed_dispatched', 'pickup_completed', 'supplier_dispatched'))
     AND ROW(OLD."costMinor", OLD.currency) IS DISTINCT FROM ROW(NEW."costMinor", NEW.currency)
  THEN
    RAISE EXCEPTION 'Settled shipping cost is immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER logistics_shipment_preserve_settled_cost
BEFORE UPDATE OF "costMinor", currency ON "FinanceShipment"
FOR EACH ROW EXECUTE FUNCTION logistics_preserve_settled_shipping_cost();

CREATE INDEX logistics_shipment_outbound_delivery_idx
  ON "FinanceShipment" ("workspaceId", "projectId", "deliveryId")
  WHERE "originShipmentId" IS NULL;

COMMIT;
