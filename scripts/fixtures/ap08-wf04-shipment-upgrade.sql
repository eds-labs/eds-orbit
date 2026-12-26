\if :seed
INSERT INTO "FinanceShipment" (
  id, "workspaceId", "projectId", "companyId", "deliveryId",
  "externalKey", "requestHash", carrier, service, parcel, lines, "providerReference",
  "bookingState", status, "trackingNumber", "costMinor", currency
)
  SELECT gen_random_uuid(), workspace, project, company, delivery,
    'wf04-legacy', 'legacy', 'external', 'parcel', '{"weightGrams":900}', '[]',
    'wf04-legacy', 'managed_dispatched', 'in_transit', 'LEGACY', 543, 'EUR'
  FROM ap04_package_fixture;
CREATE TEMP TABLE wf04_baseline AS SELECT * FROM ap04_package_legacy;
\else
DO $$
DECLARE
  project uuid;
  new_fields text[] := ARRAY[
    'workflowVersion', 'cancellationState', 'cancellation',
    'handedOverAt', 'workflowTrackingCheckedAt', 'workflowReplacesId'
  ];
BEGIN
  FOR project IN SELECT id FROM "Project" LOOP
    PERFORM set_config('app.project_id', project::text, true);
    IF EXISTS (
      SELECT * FROM wf04_baseline WHERE record->>'projectId' = project::text
      EXCEPT SELECT entity, record - new_fields FROM ap04_package_legacy
    ) OR EXISTS (
      SELECT entity, record - new_fields FROM ap04_package_legacy
      EXCEPT SELECT * FROM wf04_baseline WHERE record->>'projectId' = project::text
    ) THEN RAISE EXCEPTION 'Shipment, stock or ledger history changed during upgrade'; END IF;
    IF EXISTS (
      SELECT 1 FROM "FinanceShipment"
      WHERE "workflowVersion" <> 1 OR "cancellationState" <> 'active'
        OR "handedOverAt" IS NOT NULL OR "workflowReplacesId" IS NOT NULL
    ) THEN RAISE EXCEPTION 'New workflow fields modified historical state'; END IF;
  END LOOP;
END $$;

GRANT SELECT, INSERT ON "FinanceShipment" TO orbit_app;
SET ROLE orbit_app;
DO $$
DECLARE
  own record;
  foreign_row record;
  batch_id uuid := gen_random_uuid();
  replacement_id uuid := gen_random_uuid();
BEGIN
  SELECT * INTO STRICT own FROM ap04_package_fixture WHERE project = current_setting('app.project_id')::uuid;
  SELECT * INTO STRICT foreign_row FROM ap04_package_fixture WHERE project <> own.project;
  UPDATE "FinanceShipment" SET parcel = '{"weightGrams":501}', "workflowVersion" = 2 WHERE id = own.shipment;
  IF NOT FOUND THEN RAISE EXCEPTION 'The application role cannot edit a pending parcel'; END IF;

  BEGIN
    UPDATE "FinanceShipment" SET parcel = '{}' WHERE "externalKey" = 'wf04-legacy';
    RAISE EXCEPTION 'A dispatched parcel was editable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  UPDATE "FinanceShipment"
    SET "cancellationState" = 'cancelled', cancellation = '{"reason":"test"}'
    WHERE id = own.shipment;
  INSERT INTO "FinanceShipment" (
    id, "workspaceId", "projectId", "companyId", "deliveryId",
    "externalKey", "requestHash", carrier, service, parcel, lines, "providerReference", "workflowReplacesId"
  ) VALUES (
    replacement_id, own.workspace, own.project, own.company, own.delivery,
    'replacement', 'fixture', 'test', 'parcel', '{}', '[]', 'replacement', own.shipment
  );
  BEGIN
    INSERT INTO "FinanceShipment" (
      id, "workspaceId", "projectId", "companyId", "deliveryId",
      "externalKey", "requestHash", carrier, service, parcel, lines, "providerReference", "workflowReplacesId"
    ) VALUES (
      gen_random_uuid(), own.workspace, own.project, own.company, own.delivery,
      'duplicate', 'fixture', 'test', 'parcel', '{}', '[]', 'duplicate', own.shipment
    );
    RAISE EXCEPTION 'An active replacement was created twice';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  PERFORM set_config('app.user_id', 'wf04-actor', true);
  INSERT INTO "LogisticsShipmentBatch" ("workspaceId", "projectId", id, "actorId", action, "requestHash", entries)
    VALUES (own.workspace, own.project, batch_id, 'wf04-actor', 'print', 'synthetic', '[]');
  UPDATE "LogisticsShipmentBatch" SET "updatedAt" = now() WHERE id = batch_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'The actor cannot write batch results'; END IF;
  PERFORM set_config('app.user_id', 'wf04-other-actor', true);
  IF EXISTS (SELECT 1 FROM "LogisticsShipmentBatch") THEN RAISE EXCEPTION 'An actor can read another batch'; END IF;
  PERFORM set_config('app.user_id', 'wf04-actor', true);
  PERFORM set_config('app.project_id', foreign_row.project::text, true);
  IF EXISTS (SELECT 1 FROM "LogisticsShipmentBatch")
    OR EXISTS (SELECT 1 FROM "FinanceShipment" WHERE id = replacement_id)
  THEN RAISE EXCEPTION 'Cross-project workflow data leaked'; END IF;
END $$;
RESET ROLE;

DO $$
BEGIN
  IF has_table_privilege('orbit_auth', '"LogisticsShipmentBatch"', 'SELECT')
    OR has_table_privilege('orbit_app', '"LogisticsShipmentBatch"', 'DELETE')
    OR has_column_privilege('orbit_app', '"LogisticsShipmentBatch"', 'actorId', 'UPDATE')
  THEN RAISE EXCEPTION 'The workflow granted unexpected permissions'; END IF;
END $$;
\endif
