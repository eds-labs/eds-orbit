\if :seed
CREATE TEMP TABLE ap04_shipping_connection AS
  SELECT workspace, project, gen_random_uuid() AS id FROM ap04_package_fixture;
GRANT SELECT ON ap04_shipping_connection TO orbit_app;
INSERT INTO "Connection" (id, provider, scope, "workspaceId", "projectId", label, "createdBy", "updatedAt")
  SELECT id, 'synthetic', 'project', workspace, project, 'Shipping fixture reference', 'fixture', now()
  FROM ap04_shipping_connection;
\else
DO $$
DECLARE fixture_project uuid;
BEGIN
  FOR fixture_project IN SELECT id FROM "Project" LOOP
    PERFORM set_config('app.project_id', fixture_project::text, true);
    IF EXISTS (SELECT * FROM ap04_package_baseline WHERE record->>'projectId' = fixture_project::text
      EXCEPT SELECT * FROM ap04_package_legacy)
      OR EXISTS (SELECT * FROM ap04_package_legacy
        EXCEPT SELECT * FROM ap04_package_baseline WHERE record->>'projectId' = fixture_project::text)
    THEN RAISE EXCEPTION 'Legacy stock, ledger or shipment changed for project %', fixture_project; END IF;
    IF EXISTS (SELECT 1 FROM "LogisticsCarrier")
      OR EXISTS (SELECT 1 FROM "LogisticsCarrierAccount")
      OR EXISTS (SELECT 1 FROM "LogisticsSenderProfile")
      OR EXISTS (SELECT 1 FROM "LogisticsShippingMethod")
      OR EXISTS (SELECT 1 FROM "LogisticsShipmentMethod")
    THEN RAISE EXCEPTION 'Upgrade silently assigned a shipping method for project %', fixture_project; END IF;
  END LOOP;
END $$;

-- Mirror the existing restricted FinanceShipment grants from db-deploy.ts.
GRANT SELECT, INSERT ON "FinanceShipment" TO orbit_app;
GRANT UPDATE ("bookingState","leaseToken","leaseUntil","labelFileId","bookingId","trackingNumber","costMinor",currency,status,"lastEventAt")
  ON "FinanceShipment" TO orbit_app;

SET ROLE orbit_app;
DO $$
DECLARE
  own record;
  foreign_row record;
  carrier_id uuid := gen_random_uuid();
  account_id uuid := gen_random_uuid();
  sender_id uuid := gen_random_uuid();
  method_id uuid := gen_random_uuid();
  binding_id uuid := gen_random_uuid();
  pickup_shipment_id uuid := gen_random_uuid();
  manual_shipment_id uuid := gen_random_uuid();
BEGIN
  SELECT * INTO STRICT own FROM ap04_package_fixture WHERE project = current_setting('app.project_id')::uuid;
  SELECT * INTO STRICT foreign_row FROM ap04_package_fixture WHERE project <> own.project;
  INSERT INTO "LogisticsCarrier" (id, "workspaceId", "projectId", code, name)
    VALUES (carrier_id, own.workspace, own.project, 'CARRIER', 'Synthetic carrier');
  BEGIN
    INSERT INTO "LogisticsCarrierAccount" (id, "workspaceId", "projectId", code, name, "carrierId", "connectionId", environment)
      VALUES (account_id, own.workspace, own.project, 'FOREIGN', 'Foreign connection', carrier_id,
        (SELECT id FROM ap04_shipping_connection WHERE project = foreign_row.project), 'test');
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'Foreign connection accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  INSERT INTO "LogisticsCarrierAccount" (id, "workspaceId", "projectId", code, name, "carrierId", "connectionId", environment)
    VALUES (account_id, own.workspace, own.project, 'TEST', 'Test account', carrier_id,
      (SELECT id FROM ap04_shipping_connection WHERE project = own.project), 'test');
  INSERT INTO "LogisticsCarrierAccount" (id, "workspaceId", "projectId", code, name, "carrierId", environment)
    VALUES (gen_random_uuid(), own.workspace, own.project, 'MANUAL', 'Manual account', carrier_id, 'manual');
  INSERT INTO "LogisticsSenderProfile" (id, "workspaceId", "projectId", code, name, address)
    VALUES (sender_id, own.workspace, own.project, 'SENDER', 'Sender profile', '{"country":"DE"}');
  BEGIN
    INSERT INTO "LogisticsShippingMethod" (id, "workspaceId", "projectId", code, name, type, "accountId",
      "senderProfileId", "trackingRequired")
      VALUES (gen_random_uuid(), own.workspace, own.project, 'INVALID', 'Carrier pickup', 'pickup',
        account_id, sender_id, true);
    RAISE EXCEPTION 'Carrier or tracking required on pickup';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO "LogisticsShippingMethod" (id, "workspaceId", "projectId", code, name, type, "senderProfileId")
    VALUES (method_id, own.workspace, own.project, 'PICKUP', 'Pickup', 'pickup', sender_id);
  BEGIN
    INSERT INTO "LogisticsShipmentMethod" (id, "workspaceId", "projectId", "shipmentId", "methodId", snapshot, "creationKey")
      VALUES (binding_id, own.workspace, own.project, foreign_row.shipment, method_id, '{}', 'foreign');
    RAISE EXCEPTION 'Foreign shipment accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  INSERT INTO "FinanceShipment" (id, "workspaceId", "projectId", "companyId", "deliveryId",
    "externalKey", "requestHash", carrier, service, parcel, lines, "providerReference", "bookingState")
    SELECT pickup_shipment_id, "workspaceId", "projectId", "companyId", "deliveryId",
      'new-pickup', 'new-pickup', '', 'PICKUP', parcel, lines, 'new-pickup', 'pickup_pending'
    FROM "FinanceShipment" WHERE id = own.shipment;
  INSERT INTO "FinanceShipment" (id, "workspaceId", "projectId", "companyId", "deliveryId",
    "externalKey", "requestHash", carrier, service, parcel, lines, "providerReference", "bookingState")
    SELECT manual_shipment_id, "workspaceId", "projectId", "companyId", "deliveryId",
      'new-manual', 'new-manual', 'carrier', 'PARCEL', parcel, lines, 'new-manual', 'managed_pending'
    FROM "FinanceShipment" WHERE id = own.shipment;
  IF NOT EXISTS (SELECT 1 FROM "FinanceShipment" WHERE id = pickup_shipment_id AND "bookingState" = 'pickup_pending')
    OR NOT EXISTS (SELECT 1 FROM "FinanceShipment" WHERE id = manual_shipment_id AND "bookingState" = 'managed_pending')
  THEN RAISE EXCEPTION 'Native preparation states missing'; END IF;
  UPDATE "FinanceShipment" SET "bookingState" = 'pickup_completed', status = 'delivered'
    WHERE id = pickup_shipment_id;
  UPDATE "FinanceShipment" SET "bookingState" = 'managed_dispatched', status = 'in_transit', "trackingNumber" = 'EXT-1'
    WHERE id = manual_shipment_id;
  BEGIN
    UPDATE "FinanceShipment" SET "trackingNumber" = 'PICKUP-TRACKING' WHERE id = pickup_shipment_id;
    RAISE EXCEPTION 'Tracking accepted for native pickup';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE "FinanceShipment" SET "bookingId" = 'FAKE', "costMinor" = 500, currency = 'EUR' WHERE id = manual_shipment_id;
    RAISE EXCEPTION 'Adapter facts accepted on manually dispatched shipment';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO "LogisticsShipmentMethod" (id, "workspaceId", "projectId", "shipmentId", "methodId", snapshot, "creationKey")
    VALUES (binding_id, own.workspace, own.project, pickup_shipment_id, method_id, '{"name":"Pickup"}', 'creation');
  UPDATE "LogisticsShippingMethod" SET name = 'Renamed pickup', version = 2 WHERE id = method_id;
  UPDATE "LogisticsShipmentMethod" SET "dispatchKey" = 'dispatch', "dispatchedAt" = now() WHERE id = binding_id;
  IF NOT EXISTS (SELECT 1 FROM "LogisticsShipmentMethod" WHERE id = binding_id
    AND snapshot = '{"name":"Pickup"}' AND "dispatchKey" = 'dispatch')
  THEN RAISE EXCEPTION 'Shipment snapshot or dispatch evidence lost'; END IF;
  BEGIN
    UPDATE "LogisticsShipmentMethod" SET snapshot = '{}' WHERE id = binding_id;
    RAISE EXCEPTION 'Snapshot was writable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE "LogisticsShipmentMethod" SET "dispatchKey" = 'changed' WHERE id = binding_id;
    RAISE EXCEPTION 'Dispatch evidence was writable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  PERFORM set_config('app.project_id', foreign_row.project::text, true);
  IF EXISTS (SELECT 1 FROM "LogisticsCarrier")
    OR EXISTS (SELECT 1 FROM "LogisticsCarrierAccount")
    OR EXISTS (SELECT 1 FROM "LogisticsSenderProfile")
    OR EXISTS (SELECT 1 FROM "LogisticsShippingMethod")
    OR EXISTS (SELECT 1 FROM "LogisticsShipmentMethod")
  THEN RAISE EXCEPTION 'Shipping master visible across project scope'; END IF;
END $$;
RESET ROLE;

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'LogisticsCarrier', 'LogisticsSenderProfile', 'LogisticsCarrierAccount',
    'LogisticsShippingMethod', 'LogisticsShipmentMethod'
  ] LOOP
    IF has_table_privilege('orbit_auth', format('%I', table_name), 'SELECT')
    THEN RAISE EXCEPTION 'Auth role has access to %', table_name; END IF;
  END LOOP;
END $$;
SET ROLE orbit_migrator;
DELETE FROM "Project" WHERE id = current_setting('app.project_id')::uuid;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "LogisticsCarrier")
    OR EXISTS (SELECT 1 FROM "LogisticsCarrierAccount")
    OR EXISTS (SELECT 1 FROM "LogisticsSenderProfile")
    OR EXISTS (SELECT 1 FROM "LogisticsShippingMethod")
    OR EXISTS (SELECT 1 FROM "LogisticsShipmentMethod")
  THEN RAISE EXCEPTION 'Shipping master cascade left rows'; END IF;
END $$;
\endif
