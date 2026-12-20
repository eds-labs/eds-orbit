SELECT set_config('app.workspace_id', '10000000-0000-4000-8000-000000000001', false);
SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000001', false);

\if :seed
INSERT INTO "FinanceCounterparty" (id, "workspaceId", "projectId", name, "normalizedName")
VALUES ('51000000-0000-4000-8000-000000000001', current_setting('app.workspace_id')::uuid,
  current_setting('app.project_id')::uuid, 'Fixture Customer', 'fixture customer');
INSERT INTO "CrmCompany" (id, "workspaceId", "projectId", "externalKey", name, "counterpartyId")
VALUES ('52000000-0000-4000-8000-000000000001', current_setting('app.workspace_id')::uuid,
  current_setting('app.project_id')::uuid, 'ap04:legacy-company', 'Fixture Customer',
  '51000000-0000-4000-8000-000000000001');
INSERT INTO "FinanceSaleOffer" (id, "workspaceId", "projectId", "externalKey", "companyId", revision, snapshot)
VALUES ('53000000-0000-4000-8000-000000000001', current_setting('app.workspace_id')::uuid,
  current_setting('app.project_id')::uuid, 'ap04:legacy-offer', '52000000-0000-4000-8000-000000000001', 1, '{}');
INSERT INTO "FinanceSaleOrder" (id, "workspaceId", "projectId", "externalKey", "offerId")
VALUES ('50000000-0000-4000-8000-000000000001', current_setting('app.workspace_id')::uuid,
  current_setting('app.project_id')::uuid, 'ap04:legacy-order', '53000000-0000-4000-8000-000000000001');
CREATE TEMP TABLE ap04_pick_baseline AS
  SELECT 'stock' AS source, to_jsonb(s) AS payload FROM "FinanceStockItem" s
  UNION ALL SELECT 'movement', to_jsonb(m) FROM "FinanceStockMovement" m
  UNION ALL SELECT 'order', to_jsonb(o) FROM "FinanceSaleOrder" o;
\else
CREATE TEMP VIEW ap04_pick_after AS
  SELECT 'stock' AS source, to_jsonb(s) AS payload FROM "FinanceStockItem" s
  UNION ALL SELECT 'movement', to_jsonb(m) FROM "FinanceStockMovement" m
  UNION ALL SELECT 'order', to_jsonb(o) FROM "FinanceSaleOrder" o;

SET ROLE orbit_app;
INSERT INTO "SalesPickConfirmation"
  (id, "workspaceId", "projectId", "orderId", "requestId", "requestHash", "previewToken", "progressToken", payload, "confirmedBy")
VALUES ('60000000-0000-4000-8000-000000000001', current_setting('app.workspace_id')::uuid,
  current_setting('app.project_id')::uuid, '50000000-0000-4000-8000-000000000001',
  '70000000-0000-4000-8000-000000000001', 'fixture-request', 'fixture-preview', 'fixture-progress', '{}', 'fixture-picker');

DO $$
BEGIN
  IF (SELECT count(*) FROM "SalesPickConfirmation") <> 1 THEN
    RAISE EXCEPTION 'The owning project cannot read its pick confirmation';
  END IF;
  BEGIN
    INSERT INTO "SalesPickConfirmation"
      (id, "workspaceId", "projectId", "orderId", "requestId", "requestHash", "previewToken", "progressToken", payload, "confirmedBy")
    VALUES ('60000000-0000-4000-8000-000000000003', current_setting('app.workspace_id')::uuid,
      current_setting('app.project_id')::uuid, '50000000-0000-4000-8000-000000000001',
      '70000000-0000-4000-8000-000000000003', 'other-request', 'other-preview', 'fixture-progress', '{}', 'fixture-picker');
    RAISE EXCEPTION 'A second confirmation was attached to the same order progress';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    UPDATE "SalesPickConfirmation" SET payload = '{"changed":true}';
    RAISE EXCEPTION 'An application role changed pick evidence';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM "SalesPickConfirmation";
    RAISE EXCEPTION 'An application role deleted pick evidence';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000002', false);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "SalesPickConfirmation") THEN
    RAISE EXCEPTION 'Another project can read pick evidence';
  END IF;
  BEGIN
    INSERT INTO "SalesPickConfirmation"
      (id, "workspaceId", "projectId", "orderId", "requestId", "requestHash", "previewToken", "progressToken", payload, "confirmedBy")
    VALUES ('60000000-0000-4000-8000-000000000002', current_setting('app.workspace_id')::uuid,
      current_setting('app.project_id')::uuid, '50000000-0000-4000-8000-000000000001',
      '70000000-0000-4000-8000-000000000002', 'fixture-request', 'fixture-preview', 'fixture-progress', '{}', 'fixture-picker');
    RAISE EXCEPTION 'A confirmation was attached to another project order';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END $$;

SET ROLE orbit_auth;
DO $$
BEGIN
  IF has_table_privilege(current_user, '"SalesPickConfirmation"', 'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'The authentication role can access pick evidence';
  END IF;
END $$;

SET ROLE orbit_migrator;
SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000001', false);
DO $$
BEGIN
  IF EXISTS (
    SELECT * FROM ap04_pick_baseline
    WHERE payload->>'projectId' = current_setting('app.project_id')
    EXCEPT SELECT * FROM ap04_pick_after
  ) OR EXISTS (
    SELECT * FROM ap04_pick_after EXCEPT SELECT * FROM ap04_pick_baseline
  ) THEN RAISE EXCEPTION 'A legacy order, stock balance or stock movement changed'; END IF;
END $$;
\endif
