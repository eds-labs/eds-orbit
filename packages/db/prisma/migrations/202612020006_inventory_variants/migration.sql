BEGIN;
SET LOCAL lock_timeout = '10s';

-- The template has its own identity. Only its child articles can own stock or
-- participate in sales. Existing articles are untouched.
CREATE TABLE "InventoryVariantGroup" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "code" text NOT NULL CHECK ("code" COLLATE "C" ~ '^[A-Z0-9][A-Z0-9._-]{0,47}$'),
  "name" text NOT NULL CHECK (length(btrim("name")) BETWEEN 1 AND 160),
  "baseUnitCode" text NOT NULL,
  "axisIds" uuid[] NOT NULL,
  "active" boolean NOT NULL DEFAULT true,
  "version" integer NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inv_variant_group_scope_key" UNIQUE ("workspaceId", "projectId", "id"),
  CONSTRAINT "INVENTORY_VARIANT_GROUP_CODE_CONFLICT" UNIQUE ("projectId", "code")
);
CREATE INDEX "inv_variant_group_unit_idx" ON "InventoryVariantGroup" ("projectId", "baseUnitCode");
CREATE INDEX "inv_variant_group_axes_idx" ON "InventoryVariantGroup" USING gin ("axisIds");

-- The group defines one canonical axis order. The options array then identifies
-- one combination regardless of the labels, display order or creation request.
CREATE TABLE "InventoryVariant" (
  "articleId" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "groupId" uuid NOT NULL,
  "optionIds" uuid[] NOT NULL,
  CONSTRAINT "INVENTORY_VARIANT_COMBINATION_CONFLICT" UNIQUE ("groupId", "optionIds"),
  CONSTRAINT "inv_variant_group_fkey" FOREIGN KEY ("workspaceId", "projectId", "groupId")
    REFERENCES "InventoryVariantGroup" ("workspaceId", "projectId", "id") ON DELETE CASCADE
);

CREATE FUNCTION inventory_check_variant_group() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  axis_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW."workspaceId", NEW."projectId", NEW.code, NEW."baseUnitCode",
        NEW."axisIds", NEW."createdAt")
       IS DISTINCT FROM
       (OLD.id, OLD."workspaceId", OLD."projectId", OLD.code, OLD."baseUnitCode",
        OLD."axisIds", OLD."createdAt") THEN
      RAISE EXCEPTION USING ERRCODE = '23514',
        CONSTRAINT = 'INVENTORY_VARIANT_GROUP_IDENTITY_IMMUTABLE',
        MESSAGE = 'INVENTORY_VARIANT_GROUP_IDENTITY_IMMUTABLE';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."axisIds" IS NULL OR cardinality(NEW."axisIds") NOT BETWEEN 1 AND 5
      OR array_ndims(NEW."axisIds") <> 1 OR array_lower(NEW."axisIds", 1) <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'INVENTORY_VARIANT_AXES_INVALID',
      MESSAGE = 'INVENTORY_VARIANT_AXES_INVALID';
  END IF;
  IF array_position(NEW."axisIds", NULL) IS NOT NULL OR NEW."axisIds" <>
      ARRAY(SELECT DISTINCT selected FROM unnest(NEW."axisIds") AS axes(selected) ORDER BY selected) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'INVENTORY_VARIANT_AXES_INVALID',
      MESSAGE = 'INVENTORY_VARIANT_AXES_INVALID';
  END IF;

  FOREACH axis_id IN ARRAY NEW."axisIds" LOOP
    PERFORM 1 FROM public."InventoryAttributeDefinition" definition
      WHERE (definition."workspaceId", definition."projectId", definition.id) =
            (NEW."workspaceId", NEW."projectId", axis_id)
        AND definition.active AND definition.kind = 'single' AND definition."variantAxis"
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'INVENTORY_VARIANT_AXES_INVALID',
        MESSAGE = 'INVENTORY_VARIANT_AXES_INVALID';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

CREATE TRIGGER inventory_check_variant_group BEFORE INSERT OR UPDATE ON "InventoryVariantGroup"
  FOR EACH ROW EXECUTE FUNCTION inventory_check_variant_group();

CREATE FUNCTION inventory_check_variant() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  axis_ids uuid[];
  group_active boolean;
  position integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'INVENTORY_VARIANT_IDENTITY_IMMUTABLE',
      MESSAGE = 'INVENTORY_VARIANT_IDENTITY_IMMUTABLE';
  END IF;

  SELECT template."axisIds", template.active INTO axis_ids, group_active
    FROM public."InventoryVariantGroup" template
    WHERE (template."workspaceId", template."projectId", template.id) =
          (NEW."workspaceId", NEW."projectId", NEW."groupId")
    FOR SHARE;
  IF NOT FOUND THEN
    -- Let the scoped foreign key classify an absent or cross-project reference.
    RETURN NEW;
  END IF;
  IF NOT group_active THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'INVENTORY_VARIANT_GROUP_INACTIVE',
      MESSAGE = 'INVENTORY_VARIANT_GROUP_INACTIVE';
  END IF;
  IF NEW."optionIds" IS NULL OR cardinality(NEW."optionIds") <> cardinality(axis_ids)
      OR array_ndims(NEW."optionIds") <> 1 OR array_lower(NEW."optionIds", 1) <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'INVENTORY_VARIANT_OPTIONS_INVALID',
      MESSAGE = 'INVENTORY_VARIANT_OPTIONS_INVALID';
  END IF;

  FOR position IN 1..cardinality(axis_ids) LOOP
    PERFORM 1 FROM public."InventoryAttributeDefinition" definition
      JOIN public."InventoryAttributeOption" option ON
        (option."workspaceId", option."projectId", option."definitionId") =
        (definition."workspaceId", definition."projectId", definition.id)
      WHERE (definition."workspaceId", definition."projectId", definition.id) =
            (NEW."workspaceId", NEW."projectId", axis_ids[position])
        AND option.id = NEW."optionIds"[position] AND option.active
        AND definition.active AND definition.kind = 'single' AND definition."variantAxis"
      FOR SHARE OF definition, option;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'INVENTORY_VARIANT_OPTIONS_INVALID',
        MESSAGE = 'INVENTORY_VARIANT_OPTIONS_INVALID';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

CREATE TRIGGER inventory_check_variant BEFORE INSERT OR UPDATE ON "InventoryVariant"
  FOR EACH ROW EXECUTE FUNCTION inventory_check_variant();

-- Active state and labels can change without rewriting historical combinations.
-- A bound definition cannot cease to be a single-select variant axis.
CREATE FUNCTION inventory_keep_variant_axis() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF (NEW.kind, NEW."variantAxis") IS DISTINCT FROM (OLD.kind, OLD."variantAxis")
    AND EXISTS (
      SELECT 1 FROM public."InventoryVariantGroup" template
        WHERE (template."workspaceId", template."projectId") = (OLD."workspaceId", OLD."projectId")
          AND template."axisIds" @> ARRAY[OLD.id]
    ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'INVENTORY_VARIANT_AXIS_IN_USE',
      MESSAGE = 'INVENTORY_VARIANT_AXIS_IN_USE';
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE
  relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['InventoryVariantGroup', 'InventoryVariant'] LOOP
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

-- Existing tables are touched only at the end of the transaction.
ALTER TABLE "InventoryVariantGroup"
  ADD CONSTRAINT "inv_variant_group_project_fkey" FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  ADD CONSTRAINT "inv_variant_group_unit_fkey" FOREIGN KEY ("workspaceId", "projectId", "baseUnitCode")
    REFERENCES "InventoryUnit" ("workspaceId", "projectId", "code");
ALTER TABLE "InventoryVariant"
  ADD CONSTRAINT "inv_variant_article_fkey" FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", "id") ON DELETE CASCADE;
CREATE TRIGGER inventory_keep_variant_axis BEFORE UPDATE OF kind, "variantAxis" ON "InventoryAttributeDefinition"
  FOR EACH ROW EXECUTE FUNCTION inventory_keep_variant_axis();

COMMIT;
