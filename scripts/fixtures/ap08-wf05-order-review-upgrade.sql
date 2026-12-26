\if :seed
CREATE TEMP VIEW wf05_existing_sales AS
  SELECT 'order' AS entity, to_jsonb(o) AS record FROM "FinanceSaleOrder" o
  UNION ALL SELECT 'line', to_jsonb(l) FROM "FinanceSaleLine" l
  UNION ALL SELECT * FROM ap04_package_legacy;
CREATE TEMP TABLE wf05_sales_baseline AS SELECT * FROM wf05_existing_sales;
\else
DO $$
DECLARE fixture record;
BEGIN
  FOR fixture IN SELECT * FROM ap04_package_fixture LOOP
    PERFORM set_config('app.workspace_id', fixture.workspace::text, true);
    PERFORM set_config('app.project_id', fixture.project::text, true);
    IF EXISTS (
      SELECT * FROM wf05_sales_baseline WHERE record->>'projectId' = fixture.project::text
      EXCEPT SELECT * FROM wf05_existing_sales
    ) OR EXISTS (
      SELECT * FROM wf05_existing_sales
      EXCEPT SELECT * FROM wf05_sales_baseline WHERE record->>'projectId' = fixture.project::text
    ) THEN RAISE EXCEPTION 'Existing orders, shipments, stock or ledger changed'; END IF;
    IF EXISTS (SELECT 1 FROM "SalesOrderReview") OR EXISTS (SELECT 1 FROM "SalesOrderReviewRule")
    THEN RAISE EXCEPTION 'Upgrade silently evaluated a historical order'; END IF;
  END LOOP;
END $$;

SET ROLE orbit_app;
DO $$
DECLARE
  own record;
  foreign_row record;
  rule_id uuid := gen_random_uuid();
  review_id uuid := gen_random_uuid();
  decision_id uuid := gen_random_uuid();
BEGIN
  SELECT * INTO STRICT own FROM ap04_package_fixture WHERE project = current_setting('app.project_id')::uuid;
  SELECT * INTO STRICT foreign_row FROM ap04_package_fixture WHERE project <> own.project;
  INSERT INTO "SalesOrderReviewRule" (id, "workspaceId", "projectId", "scopeKey", scope, conditions, version, state, "createdBy")
    VALUES (rule_id, own.workspace, own.project, 'project', '{"kind":"project"}', '{"mode":"review"}', 1, 'draft', 'fixture');
  UPDATE "SalesOrderReviewRule" SET state = 'active' WHERE id = rule_id;
  INSERT INTO "SalesOrderReview" (id, "workspaceId", "projectId", "sourceKey", "sourceRevision",
    "payloadHash", "orderId", "actorId", source, status)
    VALUES (review_id, own.workspace, own.project, 'source-1', 'revision-1', 'fingerprint-1',
      own.order_id, 'fixture', '{"kind":"shop"}', 'needs_review');
  INSERT INTO "SalesOrderReviewDecision" (id, "workspaceId", "projectId", "reviewId", "actorId", kind, status, details)
    VALUES (decision_id, own.workspace, own.project, review_id, 'fixture', 'reviewed', 'needs_review', '{}');
  INSERT INTO "SalesOrderReviewHold" ("workspaceId", "projectId", kind, "subjectId", version, active, reason, "updatedBy")
    VALUES (own.workspace, own.project, 'order', own.order_id, 1, true, 'synthetic review hold', 'fixture');
  BEGIN
    UPDATE "SalesOrderReviewRule" SET conditions = '{"mode":"automatic"}' WHERE id = rule_id;
    RAISE EXCEPTION 'A published rule was writable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM "SalesOrderReviewDecision" WHERE id = decision_id;
    RAISE EXCEPTION 'A decision was deleted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO "SalesOrderReview" (id, "workspaceId", "projectId", "sourceKey", "sourceRevision",
      "payloadHash", "actorId", source, status)
      VALUES (gen_random_uuid(), own.workspace, own.project, 'source-1', 'revision-1', 'fingerprint-1',
        'fixture', '{"kind":"shop"}', 'pending');
    RAISE EXCEPTION 'A source order was accepted twice';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  PERFORM set_config('app.project_id', foreign_row.project::text, true);
  IF EXISTS (SELECT 1 FROM "SalesOrderReview" WHERE id = review_id)
    OR EXISTS (SELECT 1 FROM "SalesOrderReviewDecision" WHERE id = decision_id)
    OR EXISTS (SELECT 1 FROM "SalesOrderReviewRule" WHERE id = rule_id)
    OR EXISTS (SELECT 1 FROM "SalesOrderReviewHold" WHERE "subjectId" = own.order_id)
  THEN RAISE EXCEPTION 'Cross-project order review data leaked'; END IF;
END $$;
RESET ROLE;

DO $$
BEGIN
  IF has_table_privilege('orbit_auth', '"SalesOrderReview"', 'SELECT')
  THEN RAISE EXCEPTION 'Auth role has order review access'; END IF;
END $$;
\endif
