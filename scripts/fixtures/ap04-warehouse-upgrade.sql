\if :seed
SET ROLE orbit_migrator;
INSERT INTO "Workspace" (id, name)
VALUES ('10000000-0000-4000-8000-000000000001', 'AP04 fixture');
INSERT INTO "Project" (id, "workspaceId", name)
VALUES ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'AP04 fixture A'),
       ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'AP04 fixture B'),
       ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', 'AP04 fixture empty');

DO $$
DECLARE
  fixture record;
  scope_workspace uuid := '10000000-0000-4000-8000-000000000001';
  article_id uuid;
BEGIN
  PERFORM set_config('app.workspace_id', scope_workspace::text, true);
  FOR fixture IN SELECT * FROM (VALUES
    ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Bin-A', 7, 2, 3),
    ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'bin-a', 0, 0, 0),
    ('30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', 'Bin-A ', 1, 0, 0),
    ('30000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000002', 'Bin-A', 5, 0, 0)
  ) rows(stock_id, project_id, location, quantity, inspection, reserved) LOOP
    PERFORM set_config('app.project_id', fixture.project_id, true);
    SELECT id INTO article_id FROM "InventoryArticle"
      WHERE "workspaceId" = scope_workspace AND "projectId" = fixture.project_id::uuid AND sku = 'AP04-SKU';
    IF article_id IS NULL THEN
      article_id := gen_random_uuid();
      INSERT INTO "InventoryArticle" (id, "workspaceId", "projectId", sku, name, unit)
      VALUES (article_id, scope_workspace, fixture.project_id::uuid, 'AP04-SKU', 'Fixture', 'EA');
    END IF;
    INSERT INTO "FinanceStockItem" (id, "workspaceId", "projectId", "articleId", sku, variant, unit, location, "onHand", "inspectionOnHand", reserved, version)
    VALUES (fixture.stock_id::uuid, scope_workspace, fixture.project_id::uuid, article_id, 'AP04-SKU', 'Fixture', 'EA',
      fixture.location, fixture.quantity, fixture.inspection, fixture.reserved, 7);
  END LOOP;
END $$;
INSERT INTO "FinanceStockMovement"
  (id, "workspaceId", "projectId", "itemId", "externalKey", kind, delta, "inspectionDelta", "reservedDelta", reason, "requestHash")
VALUES
  ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
   '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001',
   'fixture:receipt', 'receipt', 7, 0, 0, 'Fixture initial receipt', 'original-01'),
  ('40000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
   '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001',
   'fixture:reserve', 'reserve', 0, 0, 3, 'Fixture initial reserve', 'original-02'),
  ('40000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001',
   '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001',
   'fixture:return-inspection', 'return_inspection_receipt', 0, 2, 0, 'Fixture return', 'original-03');
CREATE TEMP TABLE ap04_position_baseline AS SELECT to_jsonb(stock) AS payload FROM "FinanceStockItem" stock;
CREATE TEMP TABLE ap04_movement_baseline AS SELECT to_jsonb(movement) AS payload FROM "FinanceStockMovement" movement;
\else
-- Compare every original column, including IDs, quantities, versions, timestamps,
-- request hashes, and ledger references. Exact equality also proves sums and counts.
SET ROLE orbit_migrator;
SELECT set_config('app.workspace_id', '10000000-0000-4000-8000-000000000001', false);
SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000001', false);
DO $$
BEGIN
  IF EXISTS (
    SELECT payload FROM ap04_position_baseline
    WHERE payload->>'projectId' = current_setting('app.project_id')
    EXCEPT SELECT to_jsonb(stock) - 'stockLocationId' FROM "FinanceStockItem" stock
  ) OR EXISTS (
    SELECT to_jsonb(stock) - 'stockLocationId' FROM "FinanceStockItem" stock
    EXCEPT SELECT payload FROM ap04_position_baseline
  ) THEN RAISE EXCEPTION 'A legacy position changed'; END IF;
  IF EXISTS (
    SELECT payload FROM ap04_movement_baseline
    EXCEPT SELECT to_jsonb(movement) FROM "FinanceStockMovement" movement
  ) OR EXISTS (
    SELECT to_jsonb(movement) FROM "FinanceStockMovement" movement
    EXCEPT SELECT payload FROM ap04_movement_baseline
  ) THEN RAISE EXCEPTION 'A ledger row changed'; END IF;
  IF (SELECT count(DISTINCT "stockLocationId") FROM "FinanceStockItem") <> 3 OR EXISTS (
    SELECT 1 FROM "FinanceStockItem" stock
    JOIN "InventoryStockLocation" place ON place.id = stock."stockLocationId"
    WHERE place."legacyKey" <> stock.location COLLATE "C"
  ) THEN RAISE EXCEPTION 'Case or whitespace aliases were merged or remapped'; END IF;
END $$;

SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000002', false);
DO $$
BEGIN
  IF (SELECT count(*) FROM "FinanceStockItem") <> 1 OR EXISTS (
    SELECT payload FROM ap04_position_baseline
    WHERE payload->>'projectId' = current_setting('app.project_id')
    EXCEPT SELECT to_jsonb(stock) - 'stockLocationId' FROM "FinanceStockItem" stock
  ) THEN RAISE EXCEPTION 'The second project lost or inherited positions'; END IF;
  IF (SELECT count(*) FROM "InventoryWarehouse" WHERE code = 'STANDARD') <> 1 THEN
    RAISE EXCEPTION 'Duplicate warehouse code was not isolated to its project';
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON "FinanceStockItem" TO orbit_app;
GRANT SELECT, INSERT ON "InventoryArticle" TO orbit_app;
GRANT SELECT ON "InventoryArticleIdentifier" TO orbit_app;
SET ROLE orbit_app;
DO $$
DECLARE
  scope_workspace uuid := current_setting('app.workspace_id')::uuid;
  scope_project uuid := '20000000-0000-4000-8000-000000000001';
  other_project uuid := current_setting('app.project_id')::uuid;
  empty_project uuid := '20000000-0000-4000-8000-000000000003';
  first_warehouse uuid;
  foreign_warehouse uuid;
  original_place uuid;
  child_place uuid := gen_random_uuid();
  unused_place uuid;
  second_warehouse uuid := gen_random_uuid();
  rollback_position uuid := gen_random_uuid();
BEGIN
  SELECT id INTO STRICT foreign_warehouse FROM "InventoryWarehouse";
  PERFORM set_config('app.project_id', empty_project::text, true);
  IF EXISTS (SELECT 1 FROM "InventoryWarehouse") OR EXISTS (SELECT 1 FROM "InventoryStockLocation") THEN
    RAISE EXCEPTION 'Empty project inherited a warehouse';
  END IF;
  PERFORM set_config('app.project_id', scope_project::text, true);
  SELECT id INTO STRICT first_warehouse FROM "InventoryWarehouse";
  SELECT id INTO STRICT original_place FROM "InventoryStockLocation" WHERE "legacyKey" = 'Bin-A';
  SELECT id INTO STRICT unused_place FROM "InventoryStockLocation" WHERE "legacyKey" = 'bin-a';
  IF first_warehouse = foreign_warehouse OR EXISTS (SELECT 1 FROM "InventoryWarehouse" WHERE id = foreign_warehouse) THEN
    RAISE EXCEPTION 'RLS exposed another project warehouse';
  END IF;
  BEGIN
    INSERT INTO "InventoryWarehouse" (id, "workspaceId", "projectId", code, name)
    VALUES (gen_random_uuid(), scope_workspace, other_project, 'FORBIDDEN', 'Forbidden');
    RAISE EXCEPTION 'RLS allowed a write to another project';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  INSERT INTO "InventoryWarehouse" (id, "workspaceId", "projectId", code, name)
  VALUES (second_warehouse, scope_workspace, scope_project, 'SECOND', 'Second');
  INSERT INTO "InventoryStockLocation" (id, "workspaceId", "projectId", "warehouseId", "parentId", code, name, "legacyKey")
  VALUES (child_place, scope_workspace, scope_project, first_warehouse, original_place, 'CHILD', 'Named bin', 'fixture:child'),
         (gen_random_uuid(), scope_workspace, scope_project, second_warehouse, NULL, 'CHILD', 'Named bin', 'fixture:second-child');
  BEGIN
    UPDATE "InventoryStockLocation" SET "parentId" = child_place WHERE id = original_place;
    RAISE EXCEPTION 'Location cycle succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE "InventoryStockLocation" SET "warehouseId" = foreign_warehouse WHERE id = child_place;
    RAISE EXCEPTION 'Changing stable warehouse succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO "InventoryStockLocation" (id, "workspaceId", "projectId", "warehouseId", "parentId", code, name, "legacyKey")
    VALUES (gen_random_uuid(), scope_workspace, scope_project, second_warehouse, original_place, 'BAD', 'Bad parent', 'fixture:bad-parent');
    RAISE EXCEPTION 'Cross-warehouse parent succeeded';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    UPDATE "InventoryWarehouse" SET active = false WHERE id = first_warehouse;
    RAISE EXCEPTION 'Occupied warehouse deactivated';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE "InventoryStockLocation" SET active = false WHERE id = original_place;
    RAISE EXCEPTION 'Occupied place deactivated';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE "InventoryStockLocation" SET active = false WHERE id = unused_place;
  BEGIN
    UPDATE "FinanceStockItem" SET "onHand" = 1 WHERE "stockLocationId" = unused_place;
    RAISE EXCEPTION 'Inactive place accepted stock';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Old application writes omit the new FK entirely and keep the original string.
  INSERT INTO "FinanceStockItem" (id, "workspaceId", "projectId", sku, variant, unit, location, "onHand")
  VALUES (rollback_position, scope_workspace, scope_project, 'LEGACY-WRITE', 'Legacy writer', 'EA', 'Post-rollback bin', 1);
  IF NOT EXISTS (
    SELECT 1 FROM "FinanceStockItem" stock JOIN "InventoryStockLocation" place ON place.id = stock."stockLocationId"
    WHERE stock.id = rollback_position AND stock.location = 'Post-rollback bin'
      AND place."legacyKey" = 'Post-rollback bin' AND place."warehouseId" = first_warehouse
  ) THEN
    RAISE EXCEPTION 'Legacy app write was not bound to a stable location';
  END IF;
END $$;
\echo 'PASS: historical positions and ledger preserved, exact aliases, scope, hierarchy, occupancy, legacy writes'
\endif
