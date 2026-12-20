SELECT set_config('app.workspace_id', '10000000-0000-4000-8000-000000000001', false);
SELECT set_config('app.project_id', '20000000-0000-4000-8000-000000000001', false);

\if :seed
INSERT INTO "InventoryUnit" ("workspaceId", "projectId", code, label, dimension)
  SELECT "workspaceId", id, package.code, package.label, 'package'
  FROM "Project" CROSS JOIN (VALUES ('carton', 'Carton'), ('pallet', 'Pallet')) package(code, label)
  WHERE id IN ('20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002');
INSERT INTO "InventoryArticleUnit" ("workspaceId", "projectId", "articleId", "unitCode", roles, numerator, denominator)
  SELECT "workspaceId", "projectId", id, package.code, ARRAY['packaging'], package.quantity, '1'
  FROM "InventoryArticle" CROSS JOIN (VALUES ('carton', '6'), ('pallet', '48')) package(code, quantity)
  WHERE sku = 'AP04-SKU';
DO $$
DECLARE article record;
BEGIN
  FOR article IN SELECT * FROM "InventoryArticle" WHERE sku = 'AP04-SKU' LOOP
    PERFORM set_config('app.project_id', article."projectId"::text, true);
    INSERT INTO "InventoryArticleIdentifier" (id, "workspaceId", "projectId", "articleId", kind, value, "unitCode")
      SELECT gen_random_uuid(), article."workspaceId", article."projectId", article.id, 'ean', package.gtin, package.code
      FROM (VALUES ('carton', '0000000000017'), ('pallet', '0000000000024')) package(code, gtin);
  END LOOP;
END $$;
CREATE TEMP TABLE ap04_logistics_baseline AS
  SELECT 'stock' AS source, to_jsonb(s) AS payload FROM "FinanceStockItem" s
  UNION ALL SELECT 'movement', to_jsonb(m) FROM "FinanceStockMovement" m
  UNION ALL SELECT 'article', to_jsonb(a) FROM "InventoryArticle" a
  UNION ALL SELECT 'unit', to_jsonb(u) FROM "InventoryArticleUnit" u
  UNION ALL SELECT 'identifier', to_jsonb(i) FROM "InventoryArticleIdentifier" i;
\else
CREATE TEMP VIEW ap04_logistics_after AS
  SELECT 'stock' AS source, to_jsonb(s) AS payload FROM "FinanceStockItem" s
  UNION ALL SELECT 'movement', to_jsonb(m) FROM "FinanceStockMovement" m
  UNION ALL SELECT 'article', to_jsonb(a) FROM "InventoryArticle" a
  UNION ALL SELECT 'unit', to_jsonb(u) FROM "InventoryArticleUnit" u
  UNION ALL SELECT 'identifier', to_jsonb(i) FROM "InventoryArticleIdentifier" i;
DO $$
DECLARE fixture_project uuid;
BEGIN
  FOR fixture_project IN SELECT id FROM "Project" LOOP
    PERFORM set_config('app.project_id', fixture_project::text, true);
    IF EXISTS (
      SELECT * FROM ap04_logistics_baseline WHERE payload->>'projectId' = fixture_project::text
      EXCEPT SELECT * FROM ap04_logistics_after
    ) OR EXISTS (
      SELECT * FROM ap04_logistics_after
      EXCEPT SELECT * FROM ap04_logistics_baseline WHERE payload->>'projectId' = fixture_project::text
    ) THEN RAISE EXCEPTION 'A legacy article, unit, identifier, stock or ledger row changed in project %', fixture_project; END IF;
    IF EXISTS (SELECT 1 FROM "InventoryArticleLogistics") OR EXISTS (SELECT 1 FROM "LogisticsShippingClass") THEN
      RAISE EXCEPTION 'Upgrade silently assigned a shipping profile in project %', fixture_project;
    END IF;
  END LOOP;
END $$;

GRANT SELECT ON "InventoryArticle" TO orbit_app;
SET ROLE orbit_app;
DO $$
DECLARE
  workspace uuid := current_setting('app.workspace_id')::uuid;
  project_a uuid := current_setting('app.project_id')::uuid;
  project_b uuid := '20000000-0000-4000-8000-000000000002';
  class_a uuid := gen_random_uuid();
  class_b uuid := gen_random_uuid();
  article uuid := (SELECT id FROM "InventoryArticle" WHERE sku = 'AP04-SKU');
BEGIN
  INSERT INTO "LogisticsShippingClass" (id, "workspaceId", "projectId", code, name, kind)
    VALUES (class_a, workspace, project_a, 'STANDARD', 'Project A standard class', 'standard');
  PERFORM set_config('app.project_id', project_b::text, true);
  INSERT INTO "LogisticsShippingClass" (id, "workspaceId", "projectId", code, name, kind)
    VALUES (class_b, workspace, project_b, 'STANDARD', 'Project B standard class', 'standard');
  IF EXISTS (SELECT 1 FROM "LogisticsShippingClass" WHERE id = class_a) THEN
    RAISE EXCEPTION 'Cross-project class visible';
  END IF;
  PERFORM set_config('app.project_id', project_a::text, true);
  BEGIN
    INSERT INTO "InventoryArticleLogistics" (id, "workspaceId", "projectId", "articleId", "shippingClassId", "updatedBy")
      VALUES (gen_random_uuid(), workspace, project_a, article, class_b, 'fixture');
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'Cross-project class assignment accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  INSERT INTO "InventoryArticleLogistics"
    (id, "workspaceId", "projectId", "articleId", "shippingClassId", "updatedBy", "lengthMm", "widthMm", "heightMm")
    VALUES (gen_random_uuid(), workspace, project_a, article, class_a, 'fixture', 200, 100, 50);
  SET CONSTRAINTS ALL IMMEDIATE;
  IF NOT EXISTS (
    SELECT 1 FROM "InventoryArticleLogistics" WHERE "articleId" = article AND "netWeightGrams" IS NULL
      AND "lengthMm"::bigint * "widthMm" * "heightMm" = 1000000
  ) THEN RAISE EXCEPTION 'Profile dimensions or missing net weight changed'; END IF;
  BEGIN
    UPDATE "LogisticsShippingClass" SET code = 'OTHER' WHERE id = class_a;
    RAISE EXCEPTION 'Class code was mutable through the app grants';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('app.project_id', project_b::text, true);
  IF EXISTS (SELECT 1 FROM "InventoryArticleLogistics") THEN RAISE EXCEPTION 'Cross-project profile visible'; END IF;
END $$;
RESET ROLE;
SET ROLE orbit_auth;
DO $$
BEGIN
  IF has_table_privilege('orbit_auth', '"LogisticsShippingClass"', 'SELECT')
     OR has_table_privilege('orbit_auth', '"InventoryArticleLogistics"', 'SELECT') THEN
    RAISE EXCEPTION 'Auth role can access article logistics';
  END IF;
END $$;
RESET ROLE;
SET ROLE orbit_migrator;
DELETE FROM "Project" WHERE id = '20000000-0000-4000-8000-000000000001';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "InventoryArticleLogistics") OR EXISTS (SELECT 1 FROM "LogisticsShippingClass") THEN
    RAISE EXCEPTION 'Project cleanup left article logistics rows behind';
  END IF;
END $$;
\endif
