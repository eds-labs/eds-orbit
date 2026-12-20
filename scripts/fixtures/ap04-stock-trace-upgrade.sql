SET ROLE orbit_migrator;
SELECT set_config('app.workspace_id', '10000000-0000-4000-8000-000000000001', false);
SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000001', false);
DO $$
BEGIN
  IF EXISTS (
    (SELECT payload FROM ap04_position_baseline WHERE payload->>'projectId' = current_setting('app.project_id')
     EXCEPT SELECT to_jsonb(stock) FROM "FinanceStockItem" stock)
    UNION ALL
    (SELECT to_jsonb(stock) FROM "FinanceStockItem" stock
     EXCEPT SELECT payload FROM ap04_position_baseline)
  ) OR EXISTS (
    (SELECT payload FROM ap04_movement_baseline
     EXCEPT SELECT to_jsonb(ledger) FROM "FinanceStockMovement" ledger)
    UNION ALL
    (SELECT to_jsonb(ledger) FROM "FinanceStockMovement" ledger
     EXCEPT SELECT payload FROM ap04_movement_baseline)
  ) OR EXISTS (SELECT 1 FROM "InventoryStockTrace") OR
    EXISTS (SELECT 1 FROM "InventoryArticle" WHERE "trackingMode" <> 'none') THEN
    RAISE EXCEPTION 'Existing stock/ledger changed or acquired synthetic tracking';
  END IF;
  BEGIN
    UPDATE "InventoryArticle" SET "trackingMode" = 'lot' WHERE sku = 'AP04-SKU';
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'An occupied legacy position was converted without reconciliation';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

GRANT SELECT, INSERT, UPDATE ON "InventoryArticle", "FinanceStockItem" TO orbit_app;
GRANT SELECT, INSERT ON "FinanceStockMovement" TO orbit_app;
GRANT SELECT ON "Project", "InventoryArticleIdentifier" TO orbit_app;
GRANT SELECT, INSERT ON "FinanceSaleOrder", "FinanceSaleOffer", "FinanceSaleLine", "FinanceCounterparty", "CrmCompany" TO orbit_app;
GRANT SELECT, DELETE ON "Project" TO orbit_auth;
GRANT SELECT, INSERT ON "InventoryWarehouse", "InventoryStockLocation" TO orbit_app;
SET ROLE orbit_app;
DO $$
DECLARE
  scope_workspace uuid := current_setting('app.workspace_id')::uuid;
  scope_project uuid := current_setting('app.project_id')::uuid;
  article uuid := gen_random_uuid();
  stock uuid := gen_random_uuid();
  lot_old uuid := gen_random_uuid();
  lot_new uuid := gen_random_uuid();
  trace_old uuid := gen_random_uuid();
  trace_new uuid := gen_random_uuid();
  move_old uuid := gen_random_uuid();
  move_new uuid := gen_random_uuid();
  move_reservation uuid := gen_random_uuid();
  counterparty uuid := gen_random_uuid();
  company uuid := gen_random_uuid();
  offer uuid := gen_random_uuid();
  sale uuid := gen_random_uuid();
  line uuid := gen_random_uuid();
BEGIN
  INSERT INTO "InventoryArticle" (id, "workspaceId", "projectId", sku, name, unit, "trackingMode",
                                  "trackingRotation", "trackingExpiryRequired")
  VALUES (article, scope_workspace, scope_project, 'TRACE-01', 'Fixture', 'EA', 'serial', 'fefo', true);
  INSERT INTO "FinanceStockItem" (id, "workspaceId", "projectId", "articleId", sku, variant, unit, location)
  VALUES (stock, scope_workspace, scope_project, article, 'TRACE-01', 'Fixture', 'EA', 'Trace bin');
  INSERT INTO "InventoryStockLot" (id, "workspaceId", "projectId", "articleId", code, "expiresOn")
  VALUES (lot_old, scope_workspace, scope_project, article, 'LOT-OLD', CURRENT_DATE - 2),
         (lot_new, scope_workspace, scope_project, article, 'LOT-NEW', CURRENT_DATE + 2);
  INSERT INTO "FinanceStockMovement" (id, "workspaceId", "projectId", "itemId", "externalKey", kind, delta, "reservedDelta", reason, "requestHash")
  VALUES (move_old, scope_workspace, scope_project, stock, 'trace-fixture-old', 'receipt', 1, 0, 'Fixture trace', 'old'),
         (move_new, scope_workspace, scope_project, stock, 'trace-fixture-new', 'receipt', 1, 0, 'Fixture trace', 'new');
  INSERT INTO "InventoryStockTrace" (id, "workspaceId", "projectId", "articleId", "itemId", "lotId", serial, "receiptMovementId", "receivedAt", "onHand")
  VALUES (trace_old, scope_workspace, scope_project, article, stock, lot_old, 'SER-OLD', move_old, now(), 1),
         (trace_new, scope_workspace, scope_project, article, stock, lot_new, 'SER-NEW', move_new, now(), 1);
  INSERT INTO "InventoryStockTraceMovement" ("workspaceId", "projectId", "itemId", "traceId", "movementId", delta)
  VALUES (scope_workspace, scope_project, stock, trace_old, move_old, 1),
         (scope_workspace, scope_project, stock, trace_new, move_new, 1);
  UPDATE "FinanceStockItem" SET "onHand" = 2 WHERE id = stock;
  SET CONSTRAINTS ALL IMMEDIATE;
  IF inventory_trace_available(scope_workspace, scope_project, stock) <> 1 THEN
    RAISE EXCEPTION 'Expired serial was exposed for sale or valid serial was hidden';
  END IF;
  BEGIN
    UPDATE "FinanceStockItem" SET "onHand" = 1 WHERE id = stock;
    RAISE EXCEPTION 'A legacy withdrawal bypassed the breakdown';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO "InventoryStockTrace" (id, "workspaceId", "projectId", "articleId", "itemId", "lotId", serial, "receiptMovementId", "receivedAt")
    VALUES (gen_random_uuid(), scope_workspace, scope_project, article, stock, lot_new, 'SER-NEW', move_new, now());
    RAISE EXCEPTION 'A project-duplicate serial was accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- A live allocation makes the project cascade exercise the deferred DELETE guard.
  SET CONSTRAINTS ALL DEFERRED;
  INSERT INTO "FinanceCounterparty" (id, "workspaceId", "projectId", name, "normalizedName")
    VALUES (counterparty, scope_workspace, scope_project, 'Fixture traced buyer', 'fixture traced buyer');
  INSERT INTO "CrmCompany" (id, "workspaceId", "projectId", "counterpartyId", "externalKey", name)
    VALUES (company, scope_workspace, scope_project, counterparty, 'trace-fixture-company', 'Fixture traced buyer');
  INSERT INTO "FinanceSaleOffer" (id, "workspaceId", "projectId", "companyId", "externalKey", revision, snapshot)
    VALUES (offer, scope_workspace, scope_project, company, 'trace-fixture-offer', 1, '{}');
  INSERT INTO "FinanceSaleOrder" (id, "workspaceId", "projectId", "offerId", "externalKey")
    VALUES (sale, scope_workspace, scope_project, offer, 'trace-fixture-sale');
  INSERT INTO "FinanceSaleLine" (id, "workspaceId", "projectId", "itemId", "orderId", position, quantity, reserved, "unitNet", "taxBasisPoints", description)
    VALUES (line, scope_workspace, scope_project, stock, sale, 1, 1, 1, '0', 0, 'Fixture traced order item');
  INSERT INTO "FinanceStockMovement" (id, "workspaceId", "projectId", "itemId", "externalKey", kind, delta, "reservedDelta", reason, "requestHash")
    VALUES (move_reservation, scope_workspace, scope_project, stock, 'trace-fixture-reserve', 'reservation', 0, 1, 'Fixture trace reservation', 'reserve');
  INSERT INTO "InventoryStockTraceMovement" ("workspaceId", "projectId", "itemId", "traceId", "movementId", "reservedDelta")
    VALUES (scope_workspace, scope_project, stock, trace_new, move_reservation, 1);
  INSERT INTO "InventoryStockTraceReservation" ("workspaceId", "projectId", "itemId", "traceId", "ownerLineId", quantity)
    VALUES (scope_workspace, scope_project, stock, trace_new, line, 1);
  UPDATE "InventoryStockTrace" SET reserved = 1 WHERE id = trace_new;
  UPDATE "FinanceStockItem" SET reserved = 1 WHERE id = stock;
  SET CONSTRAINTS ALL IMMEDIATE;
  BEGIN
    DELETE FROM "InventoryStockTraceReservation" WHERE "traceId" = trace_new AND "ownerLineId" = line;
    RAISE EXCEPTION 'A direct allocation delete bypassed trace validation';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  PERFORM set_config('app.project_id', '20000000-0000-4000-8000-000000000002', true);
  IF EXISTS (SELECT 1 FROM "InventoryStockTrace" WHERE id = trace_new)
    OR inventory_trace_available(scope_workspace, scope_project, stock) IS NOT NULL THEN
    RAISE EXCEPTION 'A traced position escaped its project';
  END IF;
END $$;
RESET ROLE;
SET ROLE orbit_auth;
DO $$
BEGIN
  IF has_table_privilege('public."InventoryStockTrace"', 'SELECT') THEN
    RAISE EXCEPTION 'Auth role has gained trace access';
  END IF;
  DELETE FROM "Project" WHERE id = current_setting('app.project_id')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Auth role could not delete its fixture project'; END IF;
END $$;
RESET ROLE;
\echo AP04.06 upgrade, RLS, legacy writer, expiry and auth cascade checks passed.
