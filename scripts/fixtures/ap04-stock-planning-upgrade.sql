SELECT set_config('app.workspace_id', '10000000-0000-4000-8000-000000000001', false);
SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000001', false);

\if :seed
DO $$
DECLARE
  workspace uuid := current_setting('app.workspace_id')::uuid;
  project uuid := current_setting('app.project_id')::uuid;
  partner uuid := gen_random_uuid();
  supplier uuid := gen_random_uuid();
  draft uuid := gen_random_uuid();
BEGIN
  INSERT INTO "FinanceCounterparty" (id, "workspaceId", "projectId", name, "normalizedName")
  VALUES (partner, workspace, project, 'Synthetic AP04 supplier', 'synthetic ap04 supplier');
  INSERT INTO "PurchasingSupplier" (id, "workspaceId", "projectId", "partnerId", number)
  VALUES (supplier, workspace, project, partner, 1);
  INSERT INTO "PurchasingOrderDraft"
    (id, "workspaceId", "projectId", "supplierId", "supplierName", "requestId", "requestHash", currency, "contentLanguage", "priceOn")
  VALUES (draft, workspace, project, supplier, 'Synthetic AP04 supplier', gen_random_uuid(), repeat('a', 64), 'EUR', 'de', DATE '2026-12-01');
  INSERT INTO "PurchasingOrder"
    (id, "workspaceId", "projectId", "draftId", "supplierId", number, "requestId", "requestHash", "issuedBy", "shipTo")
  VALUES (gen_random_uuid(), workspace, project, draft, supplier, 1, gen_random_uuid(), repeat('c', 64), 'fixture-buyer', '{}');
END $$;

CREATE TEMP TABLE ap04_planning_baseline AS
  SELECT 'stock' AS source, to_jsonb(s) AS payload FROM "FinanceStockItem" s
  UNION ALL SELECT 'movement', to_jsonb(m) FROM "FinanceStockMovement" m
  UNION ALL SELECT 'draft', to_jsonb(d) FROM "PurchasingOrderDraft" d
  UNION ALL SELECT 'order', to_jsonb(o) FROM "PurchasingOrder" o;
\else
CREATE TEMP VIEW ap04_planning_after AS
  SELECT 'stock' AS source, to_jsonb(s) AS payload FROM "FinanceStockItem" s
  UNION ALL SELECT 'movement', to_jsonb(m) FROM "FinanceStockMovement" m
  UNION ALL SELECT 'draft', to_jsonb(d) - 'planningWarehouseId' FROM "PurchasingOrderDraft" d
  UNION ALL SELECT 'order', to_jsonb(o) - 'planningWarehouseId' FROM "PurchasingOrder" o;

DO $$
BEGIN
  IF EXISTS (
    SELECT * FROM ap04_planning_baseline WHERE payload->>'projectId' = current_setting('app.project_id')
    EXCEPT SELECT * FROM ap04_planning_after
  ) OR EXISTS (
    SELECT * FROM ap04_planning_after EXCEPT SELECT * FROM ap04_planning_baseline
  ) OR EXISTS (
    SELECT 1 FROM "PurchasingOrder" WHERE "planningWarehouseId" IS NOT NULL
    UNION ALL SELECT 1 FROM "PurchasingOrderDraft" WHERE "planningWarehouseId" IS NOT NULL
  ) THEN RAISE EXCEPTION 'A legacy position, journal row or purchasing record changed'; END IF;
END $$;

SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000002', false);
SELECT set_config('ap04.fixture.otherWarehouse', id::text, false) FROM "InventoryWarehouse" WHERE code = 'STANDARD';
SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000001', false);

GRANT SELECT ON "InventoryArticle", "InventoryWarehouse", "PurchasingOrderDraft" TO orbit_app;
GRANT INSERT ON "PurchasingOrderDraft" TO orbit_app;
SET ROLE orbit_app;
DO $$
DECLARE
  workspace uuid := current_setting('app.workspace_id')::uuid;
  project uuid := current_setting('app.project_id')::uuid;
  article uuid := (SELECT id FROM "InventoryArticle" WHERE sku = 'AP04-SKU');
  warehouse uuid := (SELECT id FROM "InventoryWarehouse" WHERE code = 'STANDARD');
  policy uuid := gen_random_uuid();
  proposal uuid := gen_random_uuid();
  request uuid := gen_random_uuid();
  draft uuid := gen_random_uuid();
BEGIN
  INSERT INTO "InventoryStockPolicy"
    (id, "workspaceId", "projectId", "articleId", "warehouseId", "unitCode", minimum, "reorderPoint",
     maximum, "safetyStock", "minimumOrder", multiple, "salesWindowDays", "updatedBy")
  VALUES (policy, workspace, project, article, warehouse, 'EA', 2, 4, 8, 1, 2, 2, 30, 'fixture-planner');

  BEGIN
    UPDATE "InventoryStockPolicy" SET "reorderPoint" = 9, version = version + 1 WHERE id = policy;
    RAISE EXCEPTION 'An incompatible policy threshold was stored';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE "InventoryStockPolicy" SET minimum = 3 WHERE id = policy;
    RAISE EXCEPTION 'A new policy revision overwrote the current version';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE "InventoryStockPolicy" SET minimum = 3, version = version + 1 WHERE id = policy;
  INSERT INTO "InventoryReplenishmentProposal"
    (id, "workspaceId", "projectId", "articleId", "warehouseId", "policyId", "policyVersion",
     "unitCode", quantity, "requestId", "requestHash", snapshot, "createdBy")
  VALUES (proposal, workspace, project, article, warehouse, policy, 2, 'EA', 4, request,
    repeat('a', 64), '{"needed":4}', 'fixture-planner');
  BEGIN
    INSERT INTO "InventoryReplenishmentProposal"
      (id, "workspaceId", "projectId", "articleId", "warehouseId", "policyId", "policyVersion",
       "unitCode", quantity, "requestId", "requestHash", snapshot, "createdBy")
    VALUES (gen_random_uuid(), workspace, project, article, warehouse, policy, 2, 'EA', 4, gen_random_uuid(),
      repeat('b', 64), '{}', 'fixture-planner');
    RAISE EXCEPTION 'A second open proposal was created for the same scope';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    UPDATE "InventoryReplenishmentProposal" SET snapshot = '{}' WHERE id = proposal;
    RAISE EXCEPTION 'The original proposal evidence was mutable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE "InventoryReplenishmentProposal" SET status = 'accepted', "closedBy" = 'fixture-buyer',
      "closedAt" = current_timestamp WHERE id = proposal;
    RAISE EXCEPTION 'A proposal was accepted without a native draft';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE "InventoryReplenishmentProposal" SET status = 'dismissed', "closedBy" = 'fixture-planner'
    WHERE id = proposal;
    RAISE EXCEPTION 'A proposal closed without a timestamp';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO "PurchasingOrderDraft"
    (id, "workspaceId", "projectId", "supplierId", "supplierName", "requestId", "requestHash",
     currency, "contentLanguage", "priceOn", "planningWarehouseId")
  SELECT draft, workspace, project, "supplierId", "supplierName", gen_random_uuid(), repeat('b', 64),
         currency, "contentLanguage", "priceOn", warehouse
  FROM "PurchasingOrderDraft" LIMIT 1;
  BEGIN
    INSERT INTO "PurchasingOrderDraft"
      (id, "workspaceId", "projectId", "supplierId", "supplierName", "requestId", "requestHash",
       currency, "contentLanguage", "priceOn", "planningWarehouseId")
    SELECT gen_random_uuid(), workspace, project, "supplierId", "supplierName", gen_random_uuid(), repeat('d', 64),
           currency, "contentLanguage", "priceOn", current_setting('ap04.fixture.otherWarehouse')::uuid
    FROM "PurchasingOrderDraft" WHERE id = draft;
    SET CONSTRAINTS purchasing_order_draft_planning_warehouse_fkey IMMEDIATE;
    RAISE EXCEPTION 'A purchasing draft linked to another project warehouse';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  UPDATE "InventoryReplenishmentProposal" SET status = 'accepted', "closedBy" = 'fixture-buyer',
    "closedAt" = current_timestamp, "purchasingDraftId" = draft WHERE id = proposal;
  SET CONSTRAINTS ALL IMMEDIATE;
  BEGIN
    UPDATE "InventoryReplenishmentProposal" SET status = 'dismissed', "purchasingDraftId" = NULL
    WHERE id = proposal;
    RAISE EXCEPTION 'An accepted proposal was modified';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO "InventoryReplenishmentProposal"
      (id, "workspaceId", "projectId", "articleId", "warehouseId", "policyId", "policyVersion",
       "unitCode", quantity, "requestId", "requestHash", snapshot, "createdBy")
    VALUES (gen_random_uuid(), workspace, project, article, warehouse, policy, 2, 'EA', 4, request,
      repeat('a', 64), '{}', 'fixture-planner');
    RAISE EXCEPTION 'A closed proposal request could be replayed as a new proposal';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  PERFORM set_config('ap04.fixture.article', article::text, false);
  PERFORM set_config('ap04.fixture.warehouse', warehouse::text, false);
END $$;

SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000002', false);
DO $$
BEGIN
  IF EXISTS (SELECT FROM "InventoryStockPolicy") OR EXISTS (SELECT FROM "InventoryReplenishmentProposal") THEN
    RAISE EXCEPTION 'A second project can read planning records';
  END IF;
  BEGIN
    INSERT INTO "InventoryStockPolicy"
      (id, "workspaceId", "projectId", "articleId", "warehouseId", "unitCode", minimum, "reorderPoint",
       maximum, "safetyStock", "minimumOrder", multiple, "salesWindowDays", "updatedBy")
    VALUES (gen_random_uuid(), current_setting('app.workspace_id')::uuid, current_setting('app.project_id')::uuid,
      current_setting('ap04.fixture.article')::uuid, current_setting('ap04.fixture.warehouse')::uuid, 'EA',
      2, 4, 8, 1, 2, 2, 30, 'fixture-planner');
    RAISE EXCEPTION 'A policy referenced another project';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END $$;

SET ROLE orbit_auth;
DO $$
BEGIN
  IF has_table_privilege(current_user, '"InventoryStockPolicy"', 'SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege(current_user, '"InventoryReplenishmentProposal"', 'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'The authentication role can access inventory planning';
  END IF;
END $$;
\endif
