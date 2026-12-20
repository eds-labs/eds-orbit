\if :seed
-- The AP04.08b fixture already captures legacy parcel, ledger and stock rows.
\else
DO $$
DECLARE fixture record;
BEGIN
  FOR fixture IN SELECT * FROM ap04_package_fixture LOOP
    PERFORM set_config('app.workspace_id', fixture.workspace::text, true);
    PERFORM set_config('app.project_id', fixture.project::text, true);
    IF EXISTS (
      SELECT * FROM ap04_package_baseline WHERE record->>'projectId' = fixture.project::text
      EXCEPT SELECT * FROM ap04_package_legacy
    ) OR EXISTS (
      SELECT * FROM ap04_package_legacy
      EXCEPT SELECT * FROM ap04_package_baseline WHERE record->>'projectId' = fixture.project::text
    ) THEN RAISE EXCEPTION 'Existing shipment, stock or ledger changed'; END IF;
  END LOOP;
END $$;

-- Mirror the deployed application grants for this standalone historical fixture.
GRANT SELECT, INSERT ON "FinanceShipment" TO orbit_app;
GRANT UPDATE ("bookingState", status, "costMinor", currency) ON "FinanceShipment" TO orbit_app;
SET ROLE orbit_app;
DO $$
DECLARE
  fixture record;
  outbound uuid := gen_random_uuid();
  inbound uuid := gen_random_uuid();
  pickup uuid := gen_random_uuid();
BEGIN
  SELECT * INTO STRICT fixture FROM ap04_package_fixture WHERE project = current_setting('app.project_id')::uuid;
  INSERT INTO "FinanceShipment" (
    id, "workspaceId", "projectId", "deliveryId", "companyId", "externalKey", "requestHash",
    carrier, service, parcel, lines, "bookingState", "providerReference"
  )
    SELECT outbound, "workspaceId", "projectId", "deliveryId", "companyId", 'external-out', 'fixture',
      'manual', 'parcel', parcel, lines, 'managed_pending', 'manual-out'
    FROM "FinanceShipment" WHERE id = fixture.shipment;

  BEGIN
    UPDATE "FinanceShipment" SET "costMinor" = 1234, currency = 'JPY'
      WHERE id = outbound;
    RAISE EXCEPTION 'Pending shipment may not retain an actual charge';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE "FinanceShipment" SET "bookingState" = 'managed_dispatched', "costMinor" = 1234
      WHERE id = outbound;
    RAISE EXCEPTION 'Unpaired actual charge accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  UPDATE "FinanceShipment"
    SET "bookingState" = 'managed_dispatched', status = 'in_transit', "costMinor" = 1234, currency = 'JPY'
    WHERE id = outbound;
  UPDATE "FinanceShipment" SET status = 'delivered' WHERE id = outbound;
  BEGIN
    UPDATE "FinanceShipment" SET "costMinor" = 9999, currency = 'EUR' WHERE id = outbound;
    RAISE EXCEPTION 'Settled actual charge was overwritten';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF NOT EXISTS (
    SELECT 1 FROM "FinanceShipment" WHERE id = outbound AND "costMinor" = 1234 AND currency = 'JPY' AND status = 'delivered'
  ) THEN RAISE EXCEPTION 'Tracking status did not preserve the actual charge'; END IF;

  INSERT INTO "FinanceShipment" (
    id, "workspaceId", "projectId", "deliveryId", "companyId", "originShipmentId",
    "externalKey", "requestHash", carrier, service, parcel, lines, "bookingState", "providerReference"
  )
    SELECT inbound, "workspaceId", "projectId", "deliveryId", "companyId", outbound,
      'external-return', 'fixture', 'manual', 'parcel', parcel, lines, 'managed_pending', 'manual-in'
    FROM "FinanceShipment" WHERE id = outbound;
  UPDATE "FinanceShipment"
    SET "bookingState" = 'managed_dispatched', status = 'in_transit', "costMinor" = 1255, currency = 'KWD'
    WHERE id = inbound;
  IF NOT EXISTS (
    SELECT 1 FROM "FinanceShipment" WHERE id = inbound AND "originShipmentId" = outbound
      AND "bookingId" IS NULL AND "costMinor" = 1255 AND currency = 'KWD'
  ) THEN RAISE EXCEPTION 'Origin-bound manual return was not retained'; END IF;

  INSERT INTO "FinanceShipment" (
    id, "workspaceId", "projectId", "deliveryId", "companyId", "externalKey", "requestHash",
    carrier, service, parcel, lines, "bookingState", "providerReference"
  )
    SELECT pickup, "workspaceId", "projectId", "deliveryId", "companyId", 'local-pickup', 'fixture',
      '', 'pickup', parcel, lines, 'pickup_pending', 'local-pickup'
    FROM "FinanceShipment" WHERE id = outbound;
  BEGIN
    UPDATE "FinanceShipment" SET "bookingState" = 'pickup_completed', "costMinor" = 100, currency = 'EUR'
      WHERE id = pickup;
    RAISE EXCEPTION 'Pickup accepted a carrier fee';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
RESET ROLE;
\endif
