SELECT set_config('app.workspace_id', '10000000-0000-4000-8000-000000000001', false);
SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000001', false);

\if :seed
CREATE TEMP TABLE ap04_counts_baseline AS
  SELECT 'stock' AS source, to_jsonb(s) AS payload FROM "FinanceStockItem" s
  UNION ALL SELECT 'movement', to_jsonb(m) FROM "FinanceStockMovement" m
  UNION ALL SELECT 'warehouse', to_jsonb(w) FROM "InventoryWarehouse" w;
\else
CREATE TEMP VIEW ap04_counts_after AS
  SELECT 'stock' AS source, to_jsonb(s) AS payload FROM "FinanceStockItem" s
  UNION ALL SELECT 'movement', to_jsonb(m) FROM "FinanceStockMovement" m
  UNION ALL SELECT 'warehouse', to_jsonb(w) FROM "InventoryWarehouse" w;
DO $$
BEGIN
  IF EXISTS (
    SELECT * FROM ap04_counts_baseline WHERE payload->>'projectId' = current_setting('app.project_id')
    EXCEPT SELECT * FROM ap04_counts_after
  ) OR EXISTS (
    SELECT * FROM ap04_counts_after EXCEPT SELECT * FROM ap04_counts_baseline
  ) THEN RAISE EXCEPTION 'A legacy warehouse, position or journal row changed'; END IF;
END $$;

SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000002', false);
SELECT set_config('ap04.fixture.otherWarehouse', id::text, false) FROM "InventoryWarehouse" WHERE code = 'STANDARD';
SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000001', false);

GRANT SELECT, UPDATE ON "FinanceStockItem" TO orbit_app;
GRANT SELECT ON "InventoryArticle" TO orbit_app;
GRANT SELECT, INSERT ON "FinanceStockMovement" TO orbit_app;
SET ROLE orbit_app;
DO $$
DECLARE
  workspace uuid := current_setting('app.workspace_id')::uuid;
  project uuid := current_setting('app.project_id')::uuid;
  warehouse uuid := (SELECT id FROM "InventoryWarehouse" WHERE code = 'STANDARD');
  item public."FinanceStockItem"%ROWTYPE;
  session_id uuid := gen_random_uuid();
  line_id uuid := gen_random_uuid();
  movement_id uuid := gen_random_uuid();
  request_id uuid := gen_random_uuid();
BEGIN
  SELECT * INTO STRICT item FROM "FinanceStockItem" WHERE id = '30000000-0000-4000-8000-000000000001';
  BEGIN
    INSERT INTO "InventoryCountSession"
      (id,"workspaceId","projectId","warehouseId",kind,"scheduledOn","assigneeId","itemIds",reason,"createdBy")
    VALUES (gen_random_uuid(),workspace,project,current_setting('ap04.fixture.otherWarehouse')::uuid,
      'scheduled',DATE '2026-12-20','fixture-counter',ARRAY[item.id],'Foreign warehouse','fixture-counter');
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'A foreign warehouse was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  INSERT INTO "InventoryCountSession"
    (id,"workspaceId","projectId","warehouseId",kind,"scheduledOn","assigneeId","itemIds",reason,"createdBy")
  VALUES (session_id,workspace,project,warehouse,'scheduled',DATE '2026-12-20','fixture-counter',
    ARRAY[item.id],'Annual count','fixture-counter');

  UPDATE "InventoryCountSession" SET status = 'counting', round = 1, version = 2, "countedAsOf" = now()
    WHERE id = session_id;
  INSERT INTO "InventoryCountLine"
    (id,"workspaceId","projectId","sessionId",round,"itemId","articleId",location,
    "positionVersion","expectedOnHand","expectedInspectionOnHand")
  VALUES (line_id,workspace,project,session_id,1,item.id,item."articleId",item.location,
    item.version,item."onHand",item."inspectionOnHand");
  UPDATE "InventoryCountLine" SET "observedOnHand" = item."onHand" - 1,
    "observedInspectionOnHand" = item."inspectionOnHand" WHERE id = line_id;
  UPDATE "InventoryCountSession" SET status = 'review', version = 3 WHERE id = session_id;
  BEGIN
    UPDATE "InventoryCountLine" SET "observedOnHand" = item."onHand" WHERE id = line_id;
    RAISE EXCEPTION 'A reviewed observation was mutable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    UPDATE "InventoryCountSession" SET status = 'closed', version = 4 WHERE id = session_id;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'An approval without journal evidence was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  UPDATE "FinanceStockItem" SET "onHand" = "onHand" - 1, version = version + 1 WHERE id = item.id;
  INSERT INTO "FinanceStockMovement"
    (id,"workspaceId","projectId","itemId","externalKey",kind,delta,"reservedDelta",reason,"requestHash")
  VALUES (movement_id,workspace,project,item.id,'fixture:inventory-count','correction',-1,0,
    'Physical count difference','fixture-count-approval');
  UPDATE "InventoryCountLine" SET "movementId" = movement_id WHERE id = line_id;
  UPDATE "InventoryCountSession" SET status = 'closed', version = 4 WHERE id = session_id;
  INSERT INTO "InventoryCountEvent"
    (id,"workspaceId","projectId","sessionId","requestId","requestHash",action,"actorId",payload)
  VALUES (gen_random_uuid(),workspace,project,session_id,request_id,'fixture-count-approval',
    'approve','fixture-approver',jsonb_build_object('movementId',movement_id));
  SET CONSTRAINTS ALL IMMEDIATE;
  BEGIN
    UPDATE "InventoryCountSession" SET version = 5, "assigneeId" = 'other' WHERE id = session_id;
    RAISE EXCEPTION 'A closed count was mutable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE "InventoryCountEvent" SET payload = '{}' WHERE "requestId" = request_id;
    RAISE EXCEPTION 'The original approval receipt was mutable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF (SELECT "onHand" FROM "FinanceStockItem" WHERE id = item.id) <> item."onHand" - 1
     OR (SELECT COUNT(*) FROM "FinanceStockMovement" WHERE id = movement_id) <> 1
     OR (SELECT "movementId" FROM "InventoryCountLine" WHERE id = line_id) IS DISTINCT FROM movement_id THEN
    RAISE EXCEPTION 'Count closure lost its original adjustment';
  END IF;
END $$;
SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000002', false);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "InventoryCountSession")
    OR EXISTS (SELECT 1 FROM "InventoryCountLine")
    OR EXISTS (SELECT 1 FROM "InventoryCountEvent") THEN
    RAISE EXCEPTION 'Another project can read inventory count history';
  END IF;
END $$;
\endif
