BEGIN;

CREATE TABLE "LogisticsShippingClass" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  code text NOT NULL CHECK (code COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('standard', 'bulky', 'dangerous')),
  active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  CONSTRAINT logistics_shipping_class_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT logistics_shipping_class_code_key UNIQUE ("workspaceId", "projectId", code),
  CONSTRAINT logistics_shipping_class_project_fk FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

CREATE TABLE "InventoryArticleLogistics" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid,
  "groupId" uuid,
  inherit boolean NOT NULL DEFAULT false,
  "netWeightGrams" int CHECK ("netWeightGrams" > 0),
  "shippingWeightGrams" int CHECK ("shippingWeightGrams" > 0),
  "lengthMm" int CHECK ("lengthMm" > 0),
  "widthMm" int CHECK ("widthMm" > 0),
  "heightMm" int CHECK ("heightMm" > 0),
  "shippingClassId" uuid,
  "separatelyShipped" boolean NOT NULL DEFAULT false,
  packages jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(packages) = 'array'),
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedBy" text NOT NULL,
  CHECK (("articleId" IS NULL) <> ("groupId" IS NULL)),
  CHECK ("groupId" IS NULL OR (NOT inherit AND packages = '[]'::jsonb)),
  CHECK ("shippingWeightGrams" IS NULL OR "netWeightGrams" IS NULL OR "shippingWeightGrams" >= "netWeightGrams"),
  CONSTRAINT inventory_article_logistics_article_key UNIQUE ("workspaceId", "projectId", "articleId"),
  CONSTRAINT inventory_article_logistics_group_key UNIQUE ("workspaceId", "projectId", "groupId"),
  CONSTRAINT inventory_article_logistics_article_fk FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT inventory_article_logistics_group_fk FOREIGN KEY ("workspaceId", "projectId", "groupId")
    REFERENCES "InventoryVariantGroup" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT inventory_article_logistics_class_fk FOREIGN KEY ("workspaceId", "projectId", "shippingClassId")
    REFERENCES "LogisticsShippingClass" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED
);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['LogisticsShippingClass', 'InventoryArticleLogistics'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY ap04_article_logistics_scope ON %I USING (
        "workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid
        AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid
      )', table_name
    );
  END LOOP;
END $$;

GRANT SELECT, INSERT ON "LogisticsShippingClass", "InventoryArticleLogistics" TO orbit_app;
GRANT UPDATE (name, kind, active, version) ON "LogisticsShippingClass" TO orbit_app;
GRANT UPDATE (inherit, "netWeightGrams", "shippingWeightGrams", "lengthMm", "widthMm", "heightMm",
  "shippingClassId", "separatelyShipped", packages, version, "updatedAt", "updatedBy")
  ON "InventoryArticleLogistics" TO orbit_app;

COMMIT;
