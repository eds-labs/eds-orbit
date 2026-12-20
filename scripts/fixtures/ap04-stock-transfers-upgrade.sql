SELECT set_config('app.workspace_id', '10000000-0000-4000-8000-000000000001', false);
SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000001', false);

\if :seed
BEGIN;
DO $$
DECLARE
  origin_bin record;
  target_bin record;
  workspace uuid := current_setting('app.workspace_id')::uuid;
  project uuid := current_setting('app.project_id')::uuid;
  article uuid := '50000000-0000-4000-8000-000000000001';
BEGIN
  SELECT * INTO STRICT origin_bin FROM "InventoryStockLocation" WHERE "projectId" = project AND "legacyKey" = 'Bin-A';
  SELECT * INTO STRICT target_bin FROM "InventoryStockLocation" WHERE "projectId" = project AND "legacyKey" = 'bin-a';
  INSERT INTO "InventoryArticle" (id, "workspaceId", "projectId", sku, name, unit, "trackingMode")
    VALUES (article, workspace, project, 'AP04-SERIAL', 'Serial fixture', 'EA', 'serial');
  INSERT INTO "FinanceStockItem"
    (id, "workspaceId", "projectId", "articleId", "stockLocationId", sku, variant, unit, location, "onHand")
    VALUES ('51000000-0000-4000-8000-000000000001', workspace, project, article,
      origin_bin.id, 'AP04-SERIAL', 'Serial fixture', 'EA', origin_bin."legacyKey", 1),
    ('51000000-0000-4000-8000-000000000002', workspace, project, article,
      target_bin.id, 'AP04-SERIAL', 'Serial fixture', 'EA', target_bin."legacyKey", 0);
  INSERT INTO "FinanceStockMovement"
    (id, "workspaceId", "projectId", "itemId", "externalKey", kind, delta, "reservedDelta", reason, "requestHash")
    VALUES ('52000000-0000-4000-8000-000000000001', workspace, project,
      '51000000-0000-4000-8000-000000000001', 'fixture:serial-receipt', 'receipt', 1, 0, 'Fixture serial receipt', 'original-04');
  INSERT INTO "InventoryStockTrace"
    (id, "workspaceId", "projectId", "articleId", "itemId", serial, "receivedAt", "receiptMovementId", "onHand")
    VALUES ('53000000-0000-4000-8000-000000000001', workspace, project, article,
      '51000000-0000-4000-8000-000000000001', 'AP04-LEGACY-SERIAL', current_timestamp,
      '52000000-0000-4000-8000-000000000001', 1);
  INSERT INTO "InventoryStockTraceMovement" ("workspaceId", "projectId", "itemId", "traceId", "movementId", delta)
    VALUES (workspace, project, '51000000-0000-4000-8000-000000000001',
      '53000000-0000-4000-8000-000000000001', '52000000-0000-4000-8000-000000000001', 1);
END $$;
COMMIT;

CREATE TEMP TABLE ap04_transfer_baseline AS
  SELECT 'stock' AS source, to_jsonb(s) AS payload FROM "FinanceStockItem" s
  UNION ALL SELECT 'movement', to_jsonb(m) FROM "FinanceStockMovement" m
  UNION ALL SELECT 'trace', to_jsonb(t) FROM "InventoryStockTrace" t
  UNION ALL SELECT 'trace-journal', to_jsonb(t) FROM "InventoryStockTraceMovement" t;
\else
CREATE TEMP VIEW ap04_transfer_after AS
  SELECT 'stock' AS source, to_jsonb(s) AS payload FROM "FinanceStockItem" s
  UNION ALL SELECT 'movement', to_jsonb(m) FROM "FinanceStockMovement" m
  UNION ALL SELECT 'trace', to_jsonb(t) - 'sourceTraceId' FROM "InventoryStockTrace" t
  UNION ALL SELECT 'trace-journal', to_jsonb(t) FROM "InventoryStockTraceMovement" t;

DO $$
BEGIN
  IF EXISTS (
    SELECT * FROM ap04_transfer_baseline
    WHERE payload->>'projectId' = current_setting('app.project_id')
    EXCEPT SELECT * FROM ap04_transfer_after
  ) OR EXISTS (
    SELECT * FROM ap04_transfer_after EXCEPT SELECT * FROM ap04_transfer_baseline
  ) THEN RAISE EXCEPTION 'A legacy position, trace or movement changed'; END IF;
END $$;

GRANT SELECT ON "FinanceStockItem", "FinanceStockMovement", "InventoryArticle" TO orbit_app;
SET ROLE orbit_app;
INSERT INTO "InventoryStockTransfer"
  (id, "workspaceId", "projectId", "articleId", "sourceItemId", "destinationItemId", "sourceTraceId", mode, quantity, reason, "createdBy")
VALUES ('54000000-0000-4000-8000-000000000001', current_setting('app.workspace_id')::uuid, current_setting('app.project_id')::uuid,
  '50000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000002',
  '53000000-0000-4000-8000-000000000001', 'transit', 1, 'Synthetic serial draft', 'fixture-picker');
INSERT INTO "InventoryStockTransferEvent" (id, "workspaceId", "projectId", "transferId", "requestId", "requestHash", kind, payload, "createdBy")
VALUES ('55000000-0000-4000-8000-000000000001', current_setting('app.workspace_id')::uuid, current_setting('app.project_id')::uuid,
  '54000000-0000-4000-8000-000000000001', '56000000-0000-4000-8000-000000000001', 'fixture-request', 'create', '{}', 'fixture-picker');

DO $$
BEGIN
  IF (SELECT count(*) FROM "InventoryStockTransfer") <> 1
     OR (SELECT count(*) FROM "InventoryStockTransferEvent") <> 1 THEN
    RAISE EXCEPTION 'An application role cannot read scoped transfer evidence';
  END IF;
  BEGIN
    UPDATE "InventoryStockTransfer" SET quantity = 5;
    RAISE EXCEPTION 'The original transfer quantity was mutable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE "InventoryStockTransfer" SET status = 'dispatched', dispatched = 1, version = 2;
    SET CONSTRAINTS inventory_stock_transfer_serial_transit_guard IMMEDIATE;
    RAISE EXCEPTION 'A live serial was counted in transit';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE "InventoryStockTransfer" SET status = 'dispatched', dispatched = 1, version = 2;
    SET CONSTRAINTS inventory_stock_transfer_journal_header IMMEDIATE;
    RAISE EXCEPTION 'The dispatched count advanced without its native journal';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    DELETE FROM "InventoryStockTransferEvent";
    RAISE EXCEPTION 'An application role deleted transfer evidence';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

SET ROLE orbit_migrator;
GRANT UPDATE ON "FinanceStockItem" TO orbit_app;
GRANT INSERT ON "FinanceStockMovement" TO orbit_app;
SET ROLE orbit_app;
DO $$
DECLARE
  workspace uuid := current_setting('app.workspace_id')::uuid;
  project uuid := current_setting('app.project_id')::uuid;
  transfer uuid := '54000000-0000-4000-8000-000000000003';
  origin uuid := '30000000-0000-4000-8000-000000000001';
  destination uuid := '30000000-0000-4000-8000-000000000002';
  outbound uuid := '52000000-0000-4000-8000-000000000002';
  inbound uuid := '52000000-0000-4000-8000-000000000003';
BEGIN
  INSERT INTO "InventoryStockTransfer"
    (id, "workspaceId", "projectId", "articleId", "sourceItemId", "destinationItemId", mode, quantity, reason, "createdBy")
  SELECT transfer, workspace, project, "articleId", origin, destination, 'transit', 3, 'Synthetic partial shipment', 'fixture-picker'
  FROM "FinanceStockItem" WHERE id = origin;

  UPDATE "FinanceStockItem" SET "onHand" = "onHand" - 3, version = version + 1 WHERE id = origin;
  INSERT INTO "FinanceStockMovement"
    (id, "workspaceId", "projectId", "itemId", "externalKey", kind, delta, "reservedDelta", reason, "requestHash")
  VALUES (outbound, workspace, project, origin, 'fixture:transfer-out', 'transfer_out', -3, 0, 'Dispatch', 'fixture-out');
  UPDATE "InventoryStockTransfer" SET status = 'dispatched', dispatched = 3, version = 2 WHERE id = transfer;
  INSERT INTO "InventoryStockTransferEvent"
    (id, "workspaceId", "projectId", "transferId", "requestId", "requestHash", kind, "outMovementId", payload, "createdBy")
  VALUES (gen_random_uuid(), workspace, project, transfer, gen_random_uuid(), 'fixture-dispatch', 'dispatch', outbound, '{}', 'fixture-picker');
  SET CONSTRAINTS ALL IMMEDIATE;
  IF (SELECT dispatched - received - returned FROM "InventoryStockTransfer" WHERE id = transfer) <> 3
     OR (SELECT "onHand" FROM "FinanceStockItem" WHERE id = origin) <> 4 THEN
    RAISE EXCEPTION 'Dispatch did not reconcile to the native journal';
  END IF;

  SET CONSTRAINTS ALL DEFERRED;
  UPDATE "FinanceStockItem" SET "onHand" = "onHand" + 2, version = version + 1 WHERE id = destination;
  INSERT INTO "FinanceStockMovement"
    (id, "workspaceId", "projectId", "itemId", "externalKey", kind, delta, "reservedDelta", reason, "requestHash")
  VALUES (inbound, workspace, project, destination, 'fixture:transfer-in', 'transfer_in', 2, 0, 'Receipt', 'fixture-in');
  UPDATE "InventoryStockTransfer" SET status = 'partially_received', received = 2, version = 3 WHERE id = transfer;
  INSERT INTO "InventoryStockTransferEvent"
    (id, "workspaceId", "projectId", "transferId", "requestId", "requestHash", kind, "inMovementId", payload, "createdBy")
  VALUES (gen_random_uuid(), workspace, project, transfer, gen_random_uuid(), 'fixture-receipt', 'receive', inbound, '{}', 'fixture-picker');
  SET CONSTRAINTS ALL IMMEDIATE;
  IF (SELECT dispatched - received - returned FROM "InventoryStockTransfer" WHERE id = transfer) <> 1
     OR (SELECT "onHand" FROM "FinanceStockItem" WHERE id = destination) <> 2 THEN
    RAISE EXCEPTION 'Partial receipt did not reconcile to the native journal';
  END IF;

  BEGIN
    SET CONSTRAINTS ALL DEFERRED;
    UPDATE "FinanceStockItem" SET "onHand" = "onHand" + 2, version = version + 1 WHERE id = destination;
    INSERT INTO "FinanceStockMovement"
      (id, "workspaceId", "projectId", "itemId", "externalKey", kind, delta, "reservedDelta", reason, "requestHash")
    VALUES ('52000000-0000-4000-8000-000000000004', workspace, project, destination,
      'fixture:failed-transfer-in', 'transfer_in', 2, 0, 'Invalid receipt', 'fixture-in-invalid');
    UPDATE "InventoryStockTransfer" SET status = 'received', received = 3, version = 4 WHERE id = transfer;
    INSERT INTO "InventoryStockTransferEvent"
      (id, "workspaceId", "projectId", "transferId", "requestId", "requestHash", kind, "inMovementId", payload, "createdBy")
    VALUES (gen_random_uuid(), workspace, project, transfer, gen_random_uuid(), 'fixture-invalid-receipt',
      'receive', '52000000-0000-4000-8000-000000000004', '{}', 'fixture-picker');
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'An unreconciled receipt was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF (SELECT dispatched - received - returned FROM "InventoryStockTransfer" WHERE id = transfer) <> 1
     OR (SELECT "onHand" FROM "FinanceStockItem" WHERE id = destination) <> 2
     OR EXISTS (SELECT 1 FROM "FinanceStockMovement" WHERE "externalKey" = 'fixture:failed-transfer-in')
     OR EXISTS (SELECT 1 FROM "InventoryStockTransferEvent" WHERE "requestHash" = 'fixture-invalid-receipt') THEN
    RAISE EXCEPTION 'Invalid receipt left a position, transfer or journal change';
  END IF;
END $$;

SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000002', false);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "InventoryStockTransfer") OR EXISTS (SELECT 1 FROM "InventoryStockTransferEvent") THEN
    RAISE EXCEPTION 'The second project can see transfer evidence';
  END IF;
  BEGIN
    INSERT INTO "InventoryStockTransfer"
      (id, "workspaceId", "projectId", "articleId", "sourceItemId", "destinationItemId", mode, quantity, reason, "createdBy")
    VALUES ('54000000-0000-4000-8000-000000000002', current_setting('app.workspace_id')::uuid, current_setting('app.project_id')::uuid,
      '50000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000001',
      '51000000-0000-4000-8000-000000000002', 'direct', 2, 'Synthetic cross-scope attempt', 'fixture-picker');
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'A transfer referenced another project';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END $$;

SET ROLE orbit_auth;
DO $$
BEGIN
  IF has_table_privilege(current_user, '"InventoryStockTransfer"', 'SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege(current_user, '"InventoryStockTransferEvent"', 'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'The authentication role can access inventory transfers';
  END IF;
END $$;
\endif
