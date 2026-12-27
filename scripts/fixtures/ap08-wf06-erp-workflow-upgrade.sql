\if :seed
INSERT INTO "SalesOrderReview" (id, "workspaceId", "projectId", "orderId", "actorId", source, status)
  SELECT gen_random_uuid(), workspace, project, order_id, 'fixture', '{"kind":"shop"}', 'needs_review'
  FROM ap04_package_fixture;
CREATE TEMP VIEW wf06_existing_sales AS
  SELECT 'order' AS entity, to_jsonb(o) AS record FROM "FinanceSaleOrder" o
  UNION ALL SELECT 'delivery', to_jsonb(d) FROM "FinanceDelivery" d
  UNION ALL SELECT 'review', to_jsonb(r) FROM "SalesOrderReview" r
  UNION ALL SELECT * FROM ap04_package_legacy;
CREATE TEMP TABLE wf06_sales_baseline AS SELECT * FROM wf06_existing_sales;
\else
DO $$
DECLARE fixture record;
BEGIN
  FOR fixture IN SELECT * FROM ap04_package_fixture LOOP
    PERFORM set_config('app.workspace_id', fixture.workspace::text, true);
    PERFORM set_config('app.project_id', fixture.project::text, true);
    IF EXISTS (
      SELECT * FROM wf06_sales_baseline WHERE record->>'projectId' = fixture.project::text
      EXCEPT SELECT * FROM wf06_existing_sales
    ) OR EXISTS (
      SELECT * FROM wf06_existing_sales
      EXCEPT SELECT * FROM wf06_sales_baseline WHERE record->>'projectId' = fixture.project::text
    ) THEN RAISE EXCEPTION 'Existing orders, reviews, deliveries, shipments, stock or ledger changed'; END IF;
    IF EXISTS (SELECT 1 FROM "ErpWorkflowDefinition") OR EXISTS (SELECT 1 FROM "ErpWorkflowRun")
      OR EXISTS (SELECT 1 FROM "ErpWorkflowReadiness")
    THEN RAISE EXCEPTION 'Upgrade silently created workflow definitions, runs or readiness tracking'; END IF;
  END LOOP;
END $$;

SET ROLE orbit_app;
DO $$
DECLARE
  own record;
  foreign_row record;
  definition_id uuid := gen_random_uuid();
  second_definition_id uuid := gen_random_uuid();
  version_id uuid := gen_random_uuid();
  second_version_id uuid := gen_random_uuid();
  run_id uuid := gen_random_uuid();
  step_id uuid := gen_random_uuid();
  attempt_id uuid := gen_random_uuid();
  conflict_id uuid := gen_random_uuid();
  action_config jsonb := '{"trigger":"manual","priority":0,"allowAutomaticBooking":false,"conditions":{},"steps":[{"action":"draft_invoice"}]}';
BEGIN
  SELECT * INTO STRICT own FROM ap04_package_fixture WHERE project = current_setting('app.project_id')::uuid;
  SELECT * INTO STRICT foreign_row FROM ap04_package_fixture WHERE project <> own.project;
  INSERT INTO "ErpWorkflowDefinition" (id, "workspaceId", "projectId", name, "draftConfig", "createdBy")
    VALUES (definition_id, own.workspace, own.project, 'Workflow fixture', action_config, 'fixture'),
      (second_definition_id, own.workspace, own.project, 'Second fixture', action_config, 'fixture');
  INSERT INTO "ErpWorkflowVersion" (id, "workspaceId", "projectId", "definitionId", version, config, "actorId")
    VALUES (version_id, own.workspace, own.project, definition_id, 1, action_config, 'fixture'),
      (second_version_id, own.workspace, own.project, second_definition_id, 1, action_config, 'fixture');
  UPDATE "ErpWorkflowDefinition" SET "activeVersionId" = version_id WHERE id = definition_id;
  INSERT INTO "ErpWorkflowRun" (id, "workspaceId", "projectId", "definitionId", "versionId", "subjectKey", "startKey", trigger, mode, state, refs, "actorId")
    VALUES (run_id, own.workspace, own.project, definition_id, version_id, own.order_id::text, 'fixture-start',
      'manual', 'manual', 'queued', jsonb_build_object('orderId', own.order_id), 'fixture');
  INSERT INTO "ErpWorkflowStep" (id, "workspaceId", "projectId", "runId", "index", state, action)
    VALUES (step_id, own.workspace, own.project, run_id, 0, 'pending', 'draft_invoice');
  INSERT INTO "ErpWorkflowAttempt" (id, "workspaceId", "projectId", "stepId", number, outcome)
    VALUES (attempt_id, own.workspace, own.project, step_id, 1, 'succeeded');
  INSERT INTO "ErpWorkflowConflict" (id, "workspaceId", "projectId", "eventId", trigger, "subjectKey", "candidateVersionIds")
    VALUES (conflict_id, own.workspace, own.project, gen_random_uuid(), 'order_ready', own.order_id::text,
      ARRAY[version_id, second_version_id]);
  INSERT INTO "ErpWorkflowReadiness" ("workspaceId", "projectId", "orderId", epoch, ready)
    VALUES (own.workspace, own.project, own.order_id, 1, true);
  UPDATE "ErpWorkflowRun" SET state = 'succeeded', cursor = 1, revision = 2 WHERE id = run_id;
  UPDATE "ErpWorkflowStep" SET state = 'succeeded', attempt = 1 WHERE id = step_id;

  SET CONSTRAINTS erp_workflow_definition_active_version_fk IMMEDIATE;
  BEGIN
    UPDATE "ErpWorkflowDefinition" SET "activeVersionId" = second_version_id WHERE id = definition_id;
    RAISE EXCEPTION 'A definition accepted another definition''s version';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    UPDATE "ErpWorkflowVersion" SET config = '{}' WHERE id = version_id;
    RAISE EXCEPTION 'Published workflow settings were writable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM "ErpWorkflowAttempt" WHERE id = attempt_id;
    RAISE EXCEPTION 'Workflow execution history was deletable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO "ErpWorkflowRun" (id, "workspaceId", "projectId", "definitionId", "versionId", "subjectKey", "startKey", trigger, mode, state, refs, "actorId")
      VALUES (gen_random_uuid(), own.workspace, own.project, definition_id, version_id, own.order_id::text, 'fixture-start',
        'manual', 'manual', 'queued', '{}', 'fixture');
    RAISE EXCEPTION 'A workflow start key was accepted twice';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  PERFORM set_config('app.workspace_id', foreign_row.workspace::text, true);
  PERFORM set_config('app.project_id', foreign_row.project::text, true);
  IF EXISTS (SELECT 1 FROM "ErpWorkflowDefinition") OR EXISTS (SELECT 1 FROM "ErpWorkflowVersion")
    OR EXISTS (SELECT 1 FROM "ErpWorkflowRun") OR EXISTS (SELECT 1 FROM "ErpWorkflowStep")
    OR EXISTS (SELECT 1 FROM "ErpWorkflowAttempt") OR EXISTS (SELECT 1 FROM "ErpWorkflowConflict")
    OR EXISTS (SELECT 1 FROM "ErpWorkflowReadiness")
  THEN RAISE EXCEPTION 'Cross-project workflow data leaked'; END IF;
  BEGIN
    INSERT INTO "ErpWorkflowStep" (id, "workspaceId", "projectId", "runId", "index", state, action)
      VALUES (gen_random_uuid(), foreign_row.workspace, foreign_row.project, run_id, 0, 'pending', 'draft_invoice');
    RAISE EXCEPTION 'A workflow step accepted a run in another project';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END $$;
RESET ROLE;

DO $$
BEGIN
  IF has_table_privilege('orbit_auth', '"ErpWorkflowRun"', 'SELECT')
  THEN RAISE EXCEPTION 'Auth role has workflow execution access'; END IF;
END $$;
\endif
