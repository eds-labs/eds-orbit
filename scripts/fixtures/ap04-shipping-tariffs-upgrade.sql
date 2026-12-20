\if :seed
CREATE TEMP TABLE ap04_tariff_fixture AS
  SELECT *, gen_random_uuid() AS sender, gen_random_uuid() AS method, gen_random_uuid() AS method_binding
  FROM ap04_package_fixture;
GRANT SELECT ON ap04_tariff_fixture TO orbit_app;
INSERT INTO "LogisticsSenderProfile" (id, "workspaceId", "projectId", code, name, address)
  SELECT sender, workspace, project, 'FIXTURE', 'Synthetic sender', '{"country":"DE"}' FROM ap04_tariff_fixture;
INSERT INTO "LogisticsShippingMethod" (id, "workspaceId", "projectId", code, name, type, "senderProfileId")
  SELECT method, workspace, project, 'PICKUP', 'Pickup', 'pickup', sender FROM ap04_tariff_fixture;
INSERT INTO "LogisticsShipmentMethod" (id, "workspaceId", "projectId", "shipmentId", "methodId", snapshot, "creationKey")
  SELECT method_binding, workspace, project, shipment, method, '{"source":"legacy"}', 'legacy-binding' FROM ap04_tariff_fixture;
CREATE TEMP TABLE ap04_tariff_master_baseline AS SELECT to_jsonb(row) AS record FROM "LogisticsShipmentMethod" row;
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
    THEN RAISE EXCEPTION 'Historical stock, ledger or shipment changed for project %', fixture_project; END IF;
    IF EXISTS (SELECT * FROM ap04_tariff_master_baseline WHERE record->>'projectId' = fixture_project::text
      EXCEPT SELECT to_jsonb(row) FROM "LogisticsShipmentMethod" row)
    THEN RAISE EXCEPTION 'Historical method binding changed for project %', fixture_project; END IF;
    IF EXISTS (SELECT 1 FROM "LogisticsShippingZone") OR EXISTS (SELECT 1 FROM "LogisticsShippingRule")
      OR EXISTS (SELECT 1 FROM "LogisticsShippingRuleRevision") OR EXISTS (SELECT 1 FROM "LogisticsShipmentTariff")
    THEN RAISE EXCEPTION 'Upgrade silently inserted tariff rules or decisions'; END IF;
  END LOOP;
END $$;

SET ROLE orbit_app;
DO $$
DECLARE
  own record;
  foreign_scope record;
  zone_id uuid := gen_random_uuid();
  rule_id uuid := gen_random_uuid();
  revision_id uuid := gen_random_uuid();
  decision_id uuid := gen_random_uuid();
  other_method uuid := gen_random_uuid();
BEGIN
  SELECT * INTO STRICT own FROM ap04_tariff_fixture WHERE project = current_setting('app.project_id')::uuid;
  SELECT * INTO STRICT foreign_scope FROM ap04_tariff_fixture WHERE project <> own.project;
  INSERT INTO "LogisticsShippingZone" (id, "workspaceId", "projectId", code, name, countries)
    VALUES (zone_id, own.workspace, own.project, 'ZONE', 'Synthetic zone', ARRAY['DE','AT']);
  INSERT INTO "LogisticsShippingRule" (id, "workspaceId", "projectId", code)
    VALUES (rule_id, own.workspace, own.project, 'RULE');

  BEGIN
    INSERT INTO "LogisticsShippingRule" (id, "workspaceId", "projectId", code)
      VALUES (gen_random_uuid(), own.workspace, own.project, 'RULE');
    RAISE EXCEPTION 'Duplicate logical rule code accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO "LogisticsShippingRuleRevision" (id, "workspaceId", "projectId", "ruleId", code, version,
      name, "methodId", "zoneId", priority, "validFrom", "validUntil", conditions, effect, "createdBy")
    VALUES (revision_id, own.workspace, own.project, rule_id, 'RULE', 1, 'Invalid interval', own.method,
      zone_id, 10, '2026-03-01T00:00:00Z', '2026-03-01T00:00:00Z', '{}', '{}', 'fixture');
    RAISE EXCEPTION 'Empty validity interval accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO "LogisticsShippingRuleRevision" (id, "workspaceId", "projectId", "ruleId", code, version,
      name, "methodId", "zoneId", priority, "validFrom", conditions, effect, "createdBy")
    VALUES (revision_id, own.workspace, own.project, rule_id, 'RULE', 1, 'Foreign method', foreign_scope.method,
      zone_id, 10, '2026-03-01T00:00:00Z', '{}', '{}', 'fixture');
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'Foreign method accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  INSERT INTO "LogisticsShippingRuleRevision" (id, "workspaceId", "projectId", "ruleId", code, version,
    name, "methodId", "zoneId", priority, "validFrom", conditions, effect, "createdBy")
  VALUES (revision_id, own.workspace, own.project, rule_id, 'RULE', 1, 'Initial revision', own.method,
    zone_id, 10, '2026-03-01T00:00:00Z', '{}', '{"amount":"5.00","currency":"EUR"}', 'fixture');

  INSERT INTO "LogisticsShippingMethod" (id, "workspaceId", "projectId", code, name, type, "senderProfileId")
    VALUES (other_method, own.workspace, own.project, 'OTHER', 'Other method', 'pickup', own.sender);
  BEGIN
    INSERT INTO "LogisticsShipmentTariff" (id, "workspaceId", "projectId", "shipmentId", "methodId", snapshot, "recordedBy")
      VALUES (decision_id, own.workspace, own.project, own.shipment, other_method, '{}', 'fixture');
    RAISE EXCEPTION 'Tariff accepted for a different bound method';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  INSERT INTO "LogisticsShipmentTariff" (id, "workspaceId", "projectId", "shipmentId", "methodId", snapshot, "recordedBy")
    VALUES (decision_id, own.workspace, own.project, own.shipment, own.method,
      jsonb_build_object('amount', '5.00', 'currency', 'EUR', 'revisionId', revision_id), 'fixture');

  INSERT INTO "LogisticsShippingRuleRevision" (id, "workspaceId", "projectId", "ruleId", code, version,
    name, "methodId", "zoneId", priority, "validFrom", conditions, effect, "createdBy")
  VALUES (gen_random_uuid(), own.workspace, own.project, rule_id, 'RULE', 2, 'Changed revision', own.method,
    zone_id, 10, '2026-04-01T00:00:00Z', '{}', '{"amount":"8.00","currency":"EUR"}', 'fixture');
  UPDATE "LogisticsShippingZone" SET countries = ARRAY['AT'], version = 2 WHERE id = zone_id;
  IF NOT EXISTS (SELECT 1 FROM "LogisticsShipmentTariff" WHERE id = decision_id
    AND snapshot->>'amount' = '5.00' AND snapshot->>'revisionId' = revision_id::text)
  THEN RAISE EXCEPTION 'Revision changed the frozen tariff'; END IF;
  BEGIN
    UPDATE "LogisticsShipmentTariff" SET snapshot = '{}' WHERE id = decision_id;
    RAISE EXCEPTION 'Tariff snapshot was writable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM "LogisticsShippingRuleRevision" WHERE id = revision_id;
    RAISE EXCEPTION 'Rule revision could be deleted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM set_config('app.project_id', foreign_scope.project::text, true);
  IF EXISTS (SELECT 1 FROM "LogisticsShippingZone") OR EXISTS (SELECT 1 FROM "LogisticsShippingRule")
    OR EXISTS (SELECT 1 FROM "LogisticsShippingRuleRevision") OR EXISTS (SELECT 1 FROM "LogisticsShipmentTariff")
  THEN RAISE EXCEPTION 'Tariffs or rules visible across project scope'; END IF;
END $$;
RESET ROLE;

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'LogisticsShippingZone', 'LogisticsShippingRule', 'LogisticsShippingRuleRevision', 'LogisticsShipmentTariff'
  ] LOOP
    IF has_table_privilege('orbit_auth', format('%I', table_name), 'SELECT')
    THEN RAISE EXCEPTION 'Auth role has access to %', table_name; END IF;
  END LOOP;
END $$;

SET ROLE orbit_migrator;
DELETE FROM "Project" WHERE id = current_setting('app.project_id')::uuid;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "LogisticsShippingZone") OR EXISTS (SELECT 1 FROM "LogisticsShippingRule")
    OR EXISTS (SELECT 1 FROM "LogisticsShippingRuleRevision") OR EXISTS (SELECT 1 FROM "LogisticsShipmentTariff")
  THEN RAISE EXCEPTION 'Tariff cascade left rows'; END IF;
END $$;
\endif
