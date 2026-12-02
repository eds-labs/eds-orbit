BEGIN;
SET LOCAL lock_timeout = '10s';

-- Existing child and axis values remain in place.
CREATE TABLE "InventoryVariantGroupAttribute" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "groupId" uuid NOT NULL,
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
  CONSTRAINT "inv_variant_attr_value_key" UNIQUE ("projectId", "groupId", "definitionId"),
  CONSTRAINT "inv_variant_attr_scope_key" UNIQUE ("workspaceId", "projectId", "id", "definitionId", "kind"),
  CONSTRAINT "inv_variant_attr_kind_fkey" FOREIGN KEY ("workspaceId", "projectId", "definitionId", "kind")
    REFERENCES "InventoryAttributeDefinition" ("workspaceId", "projectId", "id", "kind") DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT "inv_variant_attr_unit_fkey" FOREIGN KEY ("workspaceId", "projectId", "definitionId", "unitCode")
    REFERENCES "InventoryAttributeDefinition" ("workspaceId", "projectId", "id", "unitCode") DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT "inv_variant_attr_value_shape_check" CHECK (
    ("kind" IN ('text', 'multiline')) = ("textValue" IS NOT NULL)
    AND ("kind" IN ('integer', 'decimal', 'measurement')) = ("numericValue" IS NOT NULL)
    AND ("kind" = 'boolean') = ("booleanValue" IS NOT NULL)
    AND ("kind" = 'measurement') = ("unitCode" IS NOT NULL)
    AND ("kind" <> 'integer' OR trunc("numericValue") = "numericValue")
    AND ("kind" IN ('text', 'multiline') OR "translations" = '{}'::jsonb)
  )
);
CREATE INDEX "inv_variant_attr_numeric_idx" ON "InventoryVariantGroupAttribute" ("projectId", "definitionId", "numericValue");

CREATE TABLE "InventoryVariantGroupAttributeOption" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "valueId" uuid NOT NULL,
  "definitionId" uuid NOT NULL,
  "optionId" uuid NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('single', 'multi')),
  CONSTRAINT "inv_variant_attr_option_pkey" PRIMARY KEY ("projectId", "valueId", "optionId"),
  CONSTRAINT "inv_variant_attr_option_value_fkey" FOREIGN KEY ("workspaceId", "projectId", "valueId", "definitionId", "kind")
    REFERENCES "InventoryVariantGroupAttribute" ("workspaceId", "projectId", "id", "definitionId", "kind") ON DELETE CASCADE,
  CONSTRAINT "inv_variant_attr_option_def_fkey" FOREIGN KEY ("workspaceId", "projectId", "definitionId", "optionId")
    REFERENCES "InventoryAttributeOption" ("workspaceId", "projectId", "definitionId", "id") DEFERRABLE INITIALLY DEFERRED
);
CREATE UNIQUE INDEX "inv_variant_attr_option_single_key" ON "InventoryVariantGroupAttributeOption" ("projectId", "valueId") WHERE "kind" = 'single';
CREATE INDEX "inv_variant_attr_option_idx" ON "InventoryVariantGroupAttributeOption" ("projectId", "definitionId", "optionId", "valueId");

CREATE TABLE "InventoryVariantAttributeEmpty" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "definitionId" uuid NOT NULL,
  CONSTRAINT "inv_variant_empty_pkey" PRIMARY KEY ("projectId", "articleId", "definitionId"),
  CONSTRAINT "inv_variant_empty_article_fkey" FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", "id") ON DELETE CASCADE,
  -- The existing variant itself already holds a tenant-scoped FK to this same
  -- article. Together the references require a real child in the same scope.
  CONSTRAINT "inv_variant_empty_child_fkey" FOREIGN KEY ("articleId")
    REFERENCES "InventoryVariant" ("articleId") ON DELETE CASCADE,
  CONSTRAINT "inv_variant_empty_definition_fkey" FOREIGN KEY ("workspaceId", "projectId", "definitionId")
    REFERENCES "InventoryAttributeDefinition" ("workspaceId", "projectId", "id") DEFERRABLE INITIALLY DEFERRED
);

ALTER TABLE "InventoryVariantGroupAttribute"
  ADD CONSTRAINT "inv_variant_attr_group_fkey" FOREIGN KEY ("workspaceId", "projectId", "groupId")
    REFERENCES "InventoryVariantGroup" ("workspaceId", "projectId", "id") ON DELETE CASCADE;

-- Group defaults and a child's explicit empty cannot replace a fixed axis.
CREATE FUNCTION inventory_reject_variant_attribute_axis() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  axes uuid[];
BEGIN
  IF TG_TABLE_NAME = 'InventoryVariantGroupAttribute' THEN
    SELECT template."axisIds" INTO axes
      FROM public."InventoryVariantGroup" template
     WHERE (template."workspaceId", template."projectId", template.id) =
           (NEW."workspaceId", NEW."projectId", NEW."groupId");
  ELSE
    SELECT template."axisIds" INTO axes
      FROM public."InventoryVariant" child
      JOIN public."InventoryVariantGroup" template ON
        (template."workspaceId", template."projectId", template.id) =
        (child."workspaceId", child."projectId", child."groupId")
     WHERE (child."workspaceId", child."projectId", child."articleId") =
           (NEW."workspaceId", NEW."projectId", NEW."articleId");
  END IF;
  IF NEW."definitionId" = ANY(axes) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      CONSTRAINT = 'INVENTORY_VARIANT_AXIS_LOCKED', MESSAGE = 'INVENTORY_VARIANT_AXIS_LOCKED';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER inventory_reject_group_attribute_axis BEFORE INSERT ON "InventoryVariantGroupAttribute"
  FOR EACH ROW EXECUTE FUNCTION inventory_reject_variant_attribute_axis();
CREATE TRIGGER inventory_reject_empty_attribute_axis BEFORE INSERT ON "InventoryVariantAttributeEmpty"
  FOR EACH ROW EXECUTE FUNCTION inventory_reject_variant_attribute_axis();

DO $$
DECLARE
  relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'InventoryVariantGroupAttribute', 'InventoryVariantGroupAttributeOption', 'InventoryVariantAttributeEmpty'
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

COMMIT;
