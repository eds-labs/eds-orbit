SELECT set_config('app.workspace_id', '10000000-0000-4000-8000-000000000001', false);
SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000001', false);

\if :seed
CREATE TEMP TABLE ap04_package_fixture AS
  SELECT "workspaceId" AS workspace, "projectId" AS project, id AS article,
     gen_random_uuid() AS partner, gen_random_uuid() AS company,
     gen_random_uuid() AS offer, gen_random_uuid() AS order_id,
     gen_random_uuid() AS delivery, gen_random_uuid() AS shipment
  FROM "InventoryArticle" WHERE sku = 'AP04-SKU'
    AND "projectId" IN ('20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002');
GRANT SELECT ON ap04_package_fixture TO orbit_app;
INSERT INTO "InventoryUnit" ("workspaceId", "projectId", code, label, dimension)
  SELECT workspace, project, 'package-fixture', 'Fixture package unit', 'package' FROM ap04_package_fixture;
INSERT INTO "FinanceCounterparty" (id, "workspaceId", "projectId", name, "normalizedName")
  SELECT partner, workspace, project, 'Package synthetic partner', 'package synthetic partner' FROM ap04_package_fixture;
INSERT INTO "CrmCompany" (id, "workspaceId", "projectId", "externalKey", name, "counterpartyId")
  SELECT company, workspace, project, 'package-fixture', 'Package synthetic company', partner FROM ap04_package_fixture;
INSERT INTO "FinanceSaleOffer" (id, "workspaceId", "projectId", "companyId", "externalKey", revision, snapshot)
  SELECT offer, workspace, project, company, 'package-fixture', 1, '{}' FROM ap04_package_fixture;
INSERT INTO "FinanceSaleOrder" (id, "workspaceId", "projectId", "offerId", "externalKey")
  SELECT order_id, workspace, project, offer, 'package-fixture' FROM ap04_package_fixture;
INSERT INTO "FinanceDelivery" (id, "workspaceId", "projectId", "orderId", "externalKey", "requestHash", "deliveredOn", lines)
  SELECT delivery, workspace, project, order_id, 'package-fixture', 'legacy', '2026-01-01', '[]' FROM ap04_package_fixture;
INSERT INTO "FinanceShipment" (id, "workspaceId", "projectId", "companyId", "deliveryId",
  "externalKey", "requestHash", carrier, service, parcel, lines, "providerReference")
  SELECT shipment, workspace, project, company, delivery, 'package-fixture', 'legacy', 'test', 'test',
    '{"weightGrams":500,"lengthMm":60}', '[]', 'package-fixture' FROM ap04_package_fixture;
CREATE TEMP VIEW ap04_package_legacy AS
  SELECT 'stock' AS entity, to_jsonb(s) AS record FROM "FinanceStockItem" s
  UNION ALL SELECT 'movement', to_jsonb(m) FROM "FinanceStockMovement" m
  UNION ALL SELECT 'shipment', to_jsonb(s) FROM "FinanceShipment" s;
CREATE TEMP TABLE ap04_package_baseline AS SELECT * FROM ap04_package_legacy;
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
    IF EXISTS (SELECT 1 FROM "LogisticsPackaging")
      OR EXISTS (SELECT 1 FROM "LogisticsPackagingPreference")
      OR EXISTS (SELECT 1 FROM "LogisticsShipmentPackaging")
    THEN RAISE EXCEPTION 'Upgrade silently assigned packaging for project %', fixture_project; END IF;
  END LOOP;
END $$;

SET ROLE orbit_app;
DO $$
DECLARE
  own record;
  foreign_row record;
  package_id uuid := gen_random_uuid();
  evidence_id uuid := gen_random_uuid();
BEGIN
  SELECT * INTO STRICT own FROM ap04_package_fixture WHERE project = current_setting('app.project_id')::uuid;
  SELECT * INTO STRICT foreign_row FROM ap04_package_fixture WHERE project <> own.project;
  BEGIN
    INSERT INTO "LogisticsPackaging" (id, "workspaceId", "projectId", code, name, type,
        "innerLengthMm","innerWidthMm","innerHeightMm", "outerLengthMm","outerWidthMm","outerHeightMm",
        "tareGrams","maxPayloadGrams")
      VALUES (package_id,own.workspace,own.project,'BOX','Invalid carton','carton',60,50,40,59,60,50,50,1000);
    RAISE EXCEPTION 'Invalid dimensions accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO "LogisticsPackaging" (id, "workspaceId", "projectId", code, name, type,
      "innerLengthMm","innerWidthMm","innerHeightMm", "outerLengthMm","outerWidthMm","outerHeightMm",
      "tareGrams","maxPayloadGrams","costAmount","costCurrency")
    VALUES (package_id,own.workspace,own.project,'BOX','Valid carton','carton',60,50,40,70,60,50,50,1000,1.25,'EUR');

  INSERT INTO "LogisticsPackagingPreference" (id, "workspaceId", "projectId", "articleId", "unitCode", "packagingId")
    VALUES (gen_random_uuid(),own.workspace,own.project,own.article,'package-fixture',package_id);

  BEGIN
    INSERT INTO "LogisticsShipmentPackaging" (id, "workspaceId", "projectId", "shipmentId", "packagingId", snapshot, "selectionKey")
      VALUES (evidence_id,own.workspace,own.project,foreign_row.shipment,package_id,'{}','selection');
    RAISE EXCEPTION 'Foreign shipment accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  INSERT INTO "LogisticsShipmentPackaging" (id, "workspaceId", "projectId", "shipmentId", "packagingId", snapshot, "selectionKey")
    VALUES (evidence_id,own.workspace,own.project,own.shipment,package_id,'{"costAmount":"1.25","outerLengthMm":70}','selection');
  UPDATE "LogisticsPackaging" SET "costAmount" = 2, "outerLengthMm" = 75 WHERE id = package_id;
  BEGIN
    UPDATE "LogisticsShipmentPackaging" SET
      "materialItemId" = '30000000-0000-4000-8000-000000000002',
      "consumptionMovementId" = '40000000-0000-4000-8000-000000000001',
      "confirmedAt" = now(), "confirmationKey" = 'wrong-position'
    WHERE id = evidence_id;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'Movement from another material position accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  UPDATE "LogisticsShipmentPackaging" SET "confirmedAt" = now(), "confirmationKey" = 'confirmation' WHERE id = evidence_id;
  UPDATE "LogisticsShipmentPackaging" SET "returnedAt" = now(), "returnKey" = 'return' WHERE id = evidence_id;
  IF NOT EXISTS (SELECT 1 FROM "LogisticsShipmentPackaging" WHERE id = evidence_id
    AND snapshot = '{"costAmount":"1.25","outerLengthMm":70}' AND "consumptionMovementId" IS NULL AND "returnMovementId" IS NULL)
  THEN RAISE EXCEPTION 'Immutable snapshot or untracked material evidence changed'; END IF;
  BEGIN
    UPDATE "LogisticsShipmentPackaging" SET snapshot = '{}' WHERE id = evidence_id;
    RAISE EXCEPTION 'Snapshot was writable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE "LogisticsShipmentPackaging" SET "returnKey" = 'unexpected' WHERE id = evidence_id;
    RAISE EXCEPTION 'Finalized evidence was writable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  PERFORM set_config('app.project_id', foreign_row.project::text, true);
  IF EXISTS (SELECT 1 FROM "LogisticsPackaging" WHERE id = package_id)
    OR EXISTS (SELECT 1 FROM "LogisticsPackagingPreference" WHERE "packagingId" = package_id)
    OR EXISTS (SELECT 1 FROM "LogisticsShipmentPackaging" WHERE id = evidence_id)
  THEN RAISE EXCEPTION 'Packaging visible across project scope'; END IF;
END $$;
RESET ROLE;

DO $$
BEGIN
  IF has_table_privilege('orbit_auth', '"LogisticsPackaging"', 'SELECT')
    OR has_table_privilege('orbit_auth', '"LogisticsPackagingPreference"', 'SELECT')
    OR has_table_privilege('orbit_auth', '"LogisticsShipmentPackaging"', 'SELECT')
  THEN RAISE EXCEPTION 'Auth role has packaging access'; END IF;
END $$;
SET ROLE orbit_migrator;
DELETE FROM "Project" WHERE id = current_setting('app.project_id')::uuid;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "LogisticsPackaging")
    OR EXISTS (SELECT 1 FROM "LogisticsPackagingPreference")
    OR EXISTS (SELECT 1 FROM "LogisticsShipmentPackaging")
  THEN RAISE EXCEPTION 'Packaging cascade left scoped rows'; END IF;
END $$;
\endif
