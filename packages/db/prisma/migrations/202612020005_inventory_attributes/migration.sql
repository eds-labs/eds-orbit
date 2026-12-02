BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "InventoryAttributeGroup" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "code" text NOT NULL CHECK ("code" COLLATE "C" ~ '^[A-Z0-9][A-Z0-9._-]{0,47}$'),
  "name" text NOT NULL CHECK (length(btrim("name")) BETWEEN 1 AND 160),
  "description" text CHECK (length("description") <= 4000),
  "translations" jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof("translations") = 'object'),
  "sortOrder" integer NOT NULL DEFAULT 0 CHECK ("sortOrder" BETWEEN 0 AND 10000),
  "active" boolean NOT NULL DEFAULT true,
  "version" integer NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inv_attr_group_scope_key" UNIQUE ("workspaceId", "projectId", "id"),
  CONSTRAINT "inv_attr_group_code_key" UNIQUE ("projectId", "code")
);

CREATE TABLE "InventoryAttributeDefinition" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "groupId" uuid NOT NULL,
  "code" text NOT NULL CHECK ("code" COLLATE "C" ~ '^[A-Z0-9][A-Z0-9._-]{0,47}$'),
  "name" text NOT NULL CHECK (length(btrim("name")) BETWEEN 1 AND 160),
  "description" text CHECK (length("description") <= 4000),
  "translations" jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof("translations") = 'object'),
  "sortOrder" integer NOT NULL DEFAULT 0 CHECK ("sortOrder" BETWEEN 0 AND 10000),
  "active" boolean NOT NULL DEFAULT true,
  "version" integer NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "kind" text NOT NULL CHECK ("kind" IN ('text', 'multiline', 'integer', 'decimal', 'boolean', 'single', 'multi', 'measurement')),
  "unitCode" text CHECK (length(btrim("unitCode")) BETWEEN 1 AND 64),
  "translatable" boolean NOT NULL DEFAULT false,
  "filterable" boolean NOT NULL DEFAULT false,
  "variantAxis" boolean NOT NULL DEFAULT false,
  "minNumeric" numeric(38,12) CHECK ("minNumeric" <> 'NaN'::numeric),
  "maxNumeric" numeric(38,12) CHECK ("maxNumeric" <> 'NaN'::numeric),
  "precision" integer CHECK ("precision" BETWEEN 0 AND 12),
  "maxLength" integer CHECK ("maxLength" BETWEEN 1 AND 16000),
  "minOptions" integer CHECK ("minOptions" BETWEEN 0 AND 1000),
  "maxOptions" integer CHECK ("maxOptions" BETWEEN 0 AND 1000),
  "defaultValue" jsonb,
  CONSTRAINT "inv_attr_def_scope_key" UNIQUE ("workspaceId", "projectId", "id"),
  CONSTRAINT "inv_attr_def_kind_key" UNIQUE ("workspaceId", "projectId", "id", "kind"),
  CONSTRAINT "inv_attr_def_unit_key" UNIQUE ("workspaceId", "projectId", "id", "unitCode"),
  CONSTRAINT "inv_attr_def_code_key" UNIQUE ("projectId", "code"),
  CONSTRAINT "inv_attr_def_group_fkey" FOREIGN KEY ("workspaceId", "projectId", "groupId")
    REFERENCES "InventoryAttributeGroup" ("workspaceId", "projectId", "id"),
  CONSTRAINT "inv_attr_def_shape_check" CHECK (
    ("kind" = 'measurement') = ("unitCode" IS NOT NULL)
    AND (NOT "translatable" OR "kind" IN ('text', 'multiline'))
    AND ("minNumeric" IS NULL AND "maxNumeric" IS NULL AND "precision" IS NULL OR "kind" IN ('integer', 'decimal', 'measurement'))
    AND ("maxLength" IS NULL OR "kind" IN ('text', 'multiline'))
    AND ("minOptions" IS NULL AND "maxOptions" IS NULL OR "kind" IN ('single', 'multi'))
    AND ("minNumeric" IS NULL OR "maxNumeric" IS NULL OR "minNumeric" <= "maxNumeric")
    AND ("minOptions" IS NULL OR "maxOptions" IS NULL OR "minOptions" <= "maxOptions")
    AND ("defaultValue" IS NULL OR (
      jsonb_typeof("defaultValue") = 'object'
      AND ("defaultValue" ->> 'kind') IS NOT DISTINCT FROM "kind"
    ))
  )
);
CREATE INDEX "inv_attr_def_group_idx" ON "InventoryAttributeDefinition" ("projectId", "groupId", "sortOrder", "id");

CREATE TABLE "InventoryAttributeOption" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "definitionId" uuid NOT NULL,
  "code" text NOT NULL CHECK ("code" COLLATE "C" ~ '^[A-Z0-9][A-Z0-9._-]{0,47}$'),
  "name" text NOT NULL CHECK (length(btrim("name")) BETWEEN 1 AND 160),
  "description" text CHECK (length("description") <= 4000),
  "translations" jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof("translations") = 'object'),
  "sortOrder" integer NOT NULL DEFAULT 0 CHECK ("sortOrder" BETWEEN 0 AND 10000),
  "active" boolean NOT NULL DEFAULT true,
  "version" integer NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "color" text CHECK ("color" IN ('gray', 'blue', 'green', 'yellow', 'orange', 'red', 'purple', 'pink')),
  CONSTRAINT "inv_attr_opt_scope_key" UNIQUE ("workspaceId", "projectId", "definitionId", "id"),
  CONSTRAINT "inv_attr_opt_code_key" UNIQUE ("projectId", "definitionId", "code"),
  CONSTRAINT "inv_attr_opt_definition_fkey" FOREIGN KEY ("workspaceId", "projectId", "definitionId")
    REFERENCES "InventoryAttributeDefinition" ("workspaceId", "projectId", "id") ON DELETE CASCADE
);

CREATE TABLE "InventoryCategoryAttribute" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "categoryId" uuid NOT NULL,
  "definitionId" uuid NOT NULL,
  "required" boolean NOT NULL DEFAULT false,
  "inherit" boolean NOT NULL DEFAULT false,
  "sortOrder" integer NOT NULL DEFAULT 0 CHECK ("sortOrder" BETWEEN 0 AND 10000),
  "defaultValue" jsonb CHECK ("defaultValue" IS NULL OR (
    jsonb_typeof("defaultValue") = 'object'
    AND jsonb_typeof("defaultValue" -> 'kind') IS NOT DISTINCT FROM 'string'
  )),
  CONSTRAINT "inv_cat_attr_rule_key" UNIQUE ("projectId", "categoryId", "definitionId"),
  CONSTRAINT "inv_cat_attr_definition_fkey" FOREIGN KEY ("workspaceId", "projectId", "definitionId")
    REFERENCES "InventoryAttributeDefinition" ("workspaceId", "projectId", "id")
);
CREATE INDEX "inv_cat_attr_def_idx" ON "InventoryCategoryAttribute" ("projectId", "definitionId", "categoryId");

CREATE TABLE "InventoryArticleAttribute" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "definitionId" uuid NOT NULL,
  "kind" text NOT NULL,
  "textValue" text CHECK (length("textValue") <= 16000),
  "numericValue" numeric(38,12) CHECK ("numericValue" <> 'NaN'::numeric),
  "booleanValue" boolean,
  "unitCode" text,
  "translations" jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof("translations") = 'object'),
  "version" integer NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inv_article_attr_value_key" UNIQUE ("projectId", "articleId", "definitionId"),
  CONSTRAINT "inv_article_attr_scope_key" UNIQUE ("workspaceId", "projectId", "id", "definitionId", "kind"),
  CONSTRAINT "inv_article_attr_kind_fkey" FOREIGN KEY ("workspaceId", "projectId", "definitionId", "kind")
    REFERENCES "InventoryAttributeDefinition" ("workspaceId", "projectId", "id", "kind"),
  CONSTRAINT "inv_article_attr_unit_fkey" FOREIGN KEY ("workspaceId", "projectId", "definitionId", "unitCode")
    REFERENCES "InventoryAttributeDefinition" ("workspaceId", "projectId", "id", "unitCode"),
  CONSTRAINT "inv_article_attr_value_shape_check" CHECK (
    ("kind" IN ('text', 'multiline')) = ("textValue" IS NOT NULL)
    AND ("kind" IN ('integer', 'decimal', 'measurement')) = ("numericValue" IS NOT NULL)
    AND ("kind" = 'boolean') = ("booleanValue" IS NOT NULL)
    AND ("kind" = 'measurement') = ("unitCode" IS NOT NULL)
    AND ("kind" <> 'integer' OR trunc("numericValue") = "numericValue")
    AND ("kind" IN ('text', 'multiline') OR "translations" = '{}'::jsonb)
  )
);
CREATE INDEX "inv_article_attr_numeric_idx" ON "InventoryArticleAttribute" ("projectId", "definitionId", "numericValue");

CREATE TABLE "InventoryArticleAttributeOption" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "valueId" uuid NOT NULL,
  "definitionId" uuid NOT NULL,
  "optionId" uuid NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('single', 'multi')),
  CONSTRAINT "inv_article_attr_option_pkey" PRIMARY KEY ("projectId", "valueId", "optionId"),
  CONSTRAINT "inv_article_attr_option_value_fkey" FOREIGN KEY ("workspaceId", "projectId", "valueId", "definitionId", "kind")
    REFERENCES "InventoryArticleAttribute" ("workspaceId", "projectId", "id", "definitionId", "kind") ON DELETE CASCADE,
  CONSTRAINT "inv_article_attr_option_def_fkey" FOREIGN KEY ("workspaceId", "projectId", "definitionId", "optionId")
    REFERENCES "InventoryAttributeOption" ("workspaceId", "projectId", "definitionId", "id")
);
CREATE UNIQUE INDEX "inv_article_attr_option_single_key" ON "InventoryArticleAttributeOption" ("projectId", "valueId") WHERE "kind" = 'single';
CREATE INDEX "inv_article_attr_option_idx" ON "InventoryArticleAttributeOption" ("projectId", "definitionId", "optionId", "valueId");

DO $$
DECLARE
  relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'InventoryAttributeGroup', 'InventoryAttributeDefinition', 'InventoryAttributeOption',
    'InventoryCategoryAttribute', 'InventoryArticleAttribute', 'InventoryArticleAttributeOption'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', relation_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', relation_name);
    EXECUTE format($policy$
      CREATE POLICY project_scope ON %I
      USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
         AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
      WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
         AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
    $policy$, relation_name);
  END LOOP;
END $$;

-- Existing tables only participate as foreign-key targets. Add those constraints
-- last to minimize locks on the article, category and project tables.
ALTER TABLE "InventoryArticleAttribute"
  ADD CONSTRAINT "inv_article_attr_article_fkey" FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", "id") ON DELETE CASCADE;
ALTER TABLE "InventoryCategoryAttribute"
  ADD CONSTRAINT "inv_cat_attr_category_fkey" FOREIGN KEY ("workspaceId", "projectId", "categoryId")
    REFERENCES "InventoryCategory" ("workspaceId", "projectId", "id") ON DELETE CASCADE;
ALTER TABLE "InventoryAttributeGroup"
  ADD CONSTRAINT "inv_attr_group_project_fkey" FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE;
ALTER TABLE "InventoryAttributeDefinition"
  ADD CONSTRAINT "inv_attr_def_project_fkey" FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE;

COMMIT;
