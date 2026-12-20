\if :seed
-- AP04.01 allowed configuring an existing bin as quarantine while Sales
-- reservations already existed. The new migration preserves those claims.
UPDATE "InventoryStockLocation" SET zone = 'quarantine'
WHERE "projectId" = '20000000-0000-4000-8000-000000000001' AND "legacyKey" = 'Bin-A';
\else
SET ROLE orbit_migrator;
SELECT set_config('app.workspace_id', '10000000-0000-4000-8000-000000000001', false);
SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000001', false);
DO $$
BEGIN
  IF EXISTS (
    (SELECT payload FROM ap04_position_baseline WHERE payload->>'projectId' = current_setting('app.project_id')
     EXCEPT SELECT to_jsonb(stock) - 'blocked' FROM "FinanceStockItem" stock)
    UNION ALL
    (SELECT to_jsonb(stock) - 'blocked' FROM "FinanceStockItem" stock
     EXCEPT SELECT payload FROM ap04_position_baseline)
  ) OR EXISTS (
    (SELECT payload FROM ap04_movement_baseline
     EXCEPT SELECT to_jsonb(ledger) - ARRAY['blockedDelta', 'stockHoldId'] FROM "FinanceStockMovement" ledger)
    UNION ALL
    (SELECT to_jsonb(ledger) - ARRAY['blockedDelta', 'stockHoldId'] FROM "FinanceStockMovement" ledger
     EXCEPT SELECT payload FROM ap04_movement_baseline)
  ) OR EXISTS (SELECT 1 FROM "InventoryStockHold") THEN
    RAISE EXCEPTION 'Existing stock/ledger changed or acquired a synthetic standalone hold';
  END IF;
  IF EXISTS (SELECT 1 FROM "FinanceStockItem" WHERE blocked <> 0) OR
     EXISTS (SELECT 1 FROM "FinanceStockMovement" WHERE "blockedDelta" <> 0 OR "stockHoldId" IS NOT NULL) THEN
    RAISE EXCEPTION 'Existing positions or movement rows acquired a hold';
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON "FinanceStockItem" TO orbit_app;
GRANT SELECT, INSERT ON "FinanceStockMovement" TO orbit_app;
SET ROLE orbit_app;
DO $$
DECLARE
  scope_workspace uuid := current_setting('app.workspace_id')::uuid;
  scope_project uuid := current_setting('app.project_id')::uuid;
  original_stock uuid := '30000000-0000-4000-8000-000000000001';
  other_stock uuid := '30000000-0000-4000-8000-000000000002';
  foreign_stock uuid := '30000000-0000-4000-8000-000000000004';
  hold_id uuid := gen_random_uuid();
BEGIN
  BEGIN
    UPDATE "FinanceStockItem" SET reserved = reserved + 1 WHERE id = original_stock;
    RAISE EXCEPTION 'Old writer acquired a new Sales reservation in quarantine';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO "InventoryStockHold" (id, "workspaceId", "projectId", "itemId", kind, quantity, reference, "createdBy")
    VALUES (hold_id, scope_workspace, scope_project, original_stock, 'block', 2, 'isolated stock review', 'fixture');
  UPDATE "FinanceStockItem" SET blocked = 2 WHERE id = original_stock;
  INSERT INTO "FinanceStockMovement"
    (id, "workspaceId", "projectId", "itemId", "externalKey", kind, delta, "reservedDelta", "blockedDelta", "stockHoldId", reason, "requestHash")
  VALUES (gen_random_uuid(), scope_workspace, scope_project, original_stock, 'fixture:block', 'block', 0, 0, 2, hold_id, 'Stock review', 'fixture-block');
  BEGIN
    UPDATE "FinanceStockItem" SET "onHand" = 4 WHERE id = original_stock;
    RAISE EXCEPTION 'A legacy withdrawal consumed blocked or reserved stock';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  -- Legacy delivery releases its own pre-existing reservation and physical
  -- quantity. AP04.02 protects the new blocked quantity independently.
  UPDATE "FinanceStockItem" SET reserved = reserved - 1, "onHand" = "onHand" - 1 WHERE id = original_stock;
  INSERT INTO "FinanceStockMovement"
    (id, "workspaceId", "projectId", "itemId", "externalKey", kind, delta, "reservedDelta", reason, "requestHash")
  VALUES (gen_random_uuid(), scope_workspace, scope_project, original_stock, 'fixture:delivery', 'delivery', -1, -1, 'Legacy delivery', 'fixture-delivery');
  IF NOT EXISTS (
    SELECT 1 FROM "FinanceStockItem" WHERE id = original_stock AND blocked = 2 AND reserved = 2
      AND "onHand" = 6 AND "inspectionOnHand" = 2
  ) THEN RAISE EXCEPTION 'Unexpected balances after old-shape delivery'; END IF;
  BEGIN
    INSERT INTO "InventoryStockHold" (id, "workspaceId", "projectId", "itemId", kind, quantity, reference, "createdBy")
      VALUES (gen_random_uuid(), scope_workspace, scope_project, foreign_stock, 'block', 1, 'forbidden', 'fixture');
    RAISE EXCEPTION 'A hold bound to a different project';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    SET CONSTRAINTS inventory_stock_movement_hold_fkey IMMEDIATE;
    INSERT INTO "FinanceStockMovement"
      (id, "workspaceId", "projectId", "itemId", "externalKey", kind, delta, "reservedDelta", "stockHoldId", reason, "requestHash")
    VALUES (gen_random_uuid(), scope_workspace, scope_project, other_stock, 'fixture:incorrect', 'block', 0, 0, hold_id, 'Forbidden', 'fixture-incorrect');
    RAISE EXCEPTION 'Ledger linked a hold from a different position';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  UPDATE "InventoryStockHold" SET status = 'released', "closedAt" = now() WHERE id = hold_id;
  UPDATE "FinanceStockItem" SET blocked = blocked - 2 WHERE id = original_stock;
  INSERT INTO "FinanceStockMovement"
    (id, "workspaceId", "projectId", "itemId", "externalKey", kind, delta, "reservedDelta", "blockedDelta", "stockHoldId", reason, "requestHash")
  VALUES (gen_random_uuid(), scope_workspace, scope_project, original_stock, 'fixture:release', 'hold_released', 0, 0, -2, hold_id, 'Stock review closed', 'fixture-release');
  BEGIN
    UPDATE "InventoryStockHold" SET status = 'active', "closedAt" = NULL WHERE id = hold_id;
    RAISE EXCEPTION 'A released hold returned to active';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF (SELECT sum("blockedDelta") FROM "FinanceStockMovement" WHERE "stockHoldId" = hold_id) <> 0 OR
     (SELECT blocked FROM "FinanceStockItem" WHERE id = original_stock) <> 0 THEN
    RAISE EXCEPTION 'Release did not reconcile the stock position and its ledger';
  END IF;
  PERFORM set_config('app.project_id', '20000000-0000-4000-8000-000000000002', true);
  IF EXISTS (SELECT 1 FROM "InventoryStockHold") THEN RAISE EXCEPTION 'RLS exposed a different project hold'; END IF;
  IF (SELECT count(*) FROM "FinanceStockItem" WHERE id = foreign_stock AND "onHand" = 5 AND blocked = 0) <> 1 THEN
    RAISE EXCEPTION 'Second project lost its independent stock balance';
  END IF;
END $$;
RESET ROLE;
\echo 'AP04.02 preserved stock and ledger snapshots, protected existing stock with holds, and upheld scope and rollback write guards.'
\endif
