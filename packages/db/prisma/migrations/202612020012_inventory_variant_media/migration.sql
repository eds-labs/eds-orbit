BEGIN;
SET LOCAL lock_timeout = '10s';

-- Existing assignment and sellable variant identities stay authoritative.
-- These keys let the new links express their same-group invariant directly.
ALTER TABLE "InventoryMediaAssignment" ADD CONSTRAINT "inv_media_group_image_source_key"
  UNIQUE ("workspaceId", "projectId", "variantGroupId", id, kind);
ALTER TABLE "InventoryVariant" ADD CONSTRAINT "inv_variant_group_article_key"
  UNIQUE ("workspaceId", "projectId", "groupId", "articleId");

CREATE TABLE "InventoryVariantOptionImage" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "groupId" uuid NOT NULL,
  "assignmentId" uuid NOT NULL,
  "definitionId" uuid NOT NULL,
  "optionId" uuid NOT NULL,
  "sortOrder" integer NOT NULL DEFAULT 0 CHECK ("sortOrder" BETWEEN 0 AND 10000),
  "preferredMain" boolean NOT NULL DEFAULT false,
  "sourceKind" text NOT NULL DEFAULT 'image' CHECK ("sourceKind" = 'image'),
  CONSTRAINT "inv_variant_option_image_pkey" PRIMARY KEY ("projectId", "groupId", "assignmentId", "definitionId", "optionId"),
  CONSTRAINT "inv_variant_option_image_source_fkey" FOREIGN KEY ("workspaceId", "projectId", "groupId", "assignmentId", "sourceKind")
    REFERENCES "InventoryMediaAssignment" ("workspaceId", "projectId", "variantGroupId", id, kind) ON DELETE CASCADE,
  CONSTRAINT "inv_variant_option_image_choice_fkey" FOREIGN KEY ("workspaceId", "projectId", "definitionId", "optionId")
    REFERENCES "InventoryAttributeOption" ("workspaceId", "projectId", "definitionId", id) DEFERRABLE INITIALLY DEFERRED
);
CREATE UNIQUE INDEX "inv_variant_option_image_main_key"
  ON "InventoryVariantOptionImage" ("projectId", "groupId", "definitionId", "optionId")
  WHERE "preferredMain";
CREATE INDEX "inv_variant_option_image_choice_idx" ON "InventoryVariantOptionImage" ("projectId", "definitionId", "optionId");

CREATE TABLE "InventoryVariantMediaExclusion" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "groupId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "assignmentId" uuid NOT NULL,
  "sourceKind" text NOT NULL CHECK ("sourceKind" IN ('image','document','video')),
  CONSTRAINT "inv_variant_media_exclusion_pkey" PRIMARY KEY ("projectId", "articleId", "assignmentId"),
  CONSTRAINT "inv_variant_media_exclusion_article_fkey" FOREIGN KEY ("workspaceId", "projectId", "groupId", "articleId")
    REFERENCES "InventoryVariant" ("workspaceId", "projectId", "groupId", "articleId") ON DELETE CASCADE,
  CONSTRAINT "inv_variant_media_exclusion_source_fkey" FOREIGN KEY ("workspaceId", "projectId", "groupId", "assignmentId", "sourceKind")
    REFERENCES "InventoryMediaAssignment" ("workspaceId", "projectId", "variantGroupId", id, kind) ON DELETE CASCADE
);
CREATE INDEX "inv_variant_media_exclusion_source_idx" ON "InventoryVariantMediaExclusion" ("projectId", "groupId", "assignmentId");

CREATE TABLE "InventoryVariantMediaPreference" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "groupId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "replaceGallery" boolean NOT NULL DEFAULT false,
  "noMain" boolean NOT NULL DEFAULT false,
  CONSTRAINT "inv_variant_media_preference_pkey" PRIMARY KEY ("projectId", "articleId"),
  CONSTRAINT "inv_variant_media_preference_article_fkey" FOREIGN KEY ("workspaceId", "projectId", "groupId", "articleId")
    REFERENCES "InventoryVariant" ("workspaceId", "projectId", "groupId", "articleId") ON DELETE CASCADE
);

CREATE TABLE "InventoryVariantMediaGroupPreference" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "groupId" uuid NOT NULL,
  "axisPriority" uuid[] NOT NULL CHECK (cardinality("axisPriority") BETWEEN 1 AND 5),
  CONSTRAINT "inv_variant_media_group_preference_pkey" PRIMARY KEY ("projectId", "groupId"),
  CONSTRAINT "inv_variant_media_group_preference_group_fkey" FOREIGN KEY ("workspaceId", "projectId", "groupId")
    REFERENCES "InventoryVariantGroup" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

CREATE FUNCTION inventory_check_media_axis_priority() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."InventoryVariantGroup" AS template
    WHERE (template."workspaceId", template."projectId", template.id) =
      (NEW."workspaceId", NEW."projectId", NEW."groupId")
        AND cardinality(NEW."axisPriority") = cardinality(template."axisIds")
        AND ARRAY(SELECT axis FROM unnest(NEW."axisPriority") AS priorities(axis) ORDER BY axis) = template."axisIds"
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      CONSTRAINT = 'inv_variant_media_group_axis_priority_check',
      MESSAGE = 'The media priority must include each group axis once';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_check_media_axis_priority
  BEFORE INSERT OR UPDATE ON "InventoryVariantMediaGroupPreference"
  FOR EACH ROW EXECUTE FUNCTION inventory_check_media_axis_priority();

-- The group stores canonical axis order as an immutable array, so membership
-- uses a check at insertion and the dedicated option FK enforces its definition.
CREATE FUNCTION inventory_check_option_image_axis() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."InventoryVariantGroup" AS template
    WHERE (template."workspaceId", template."projectId", template.id) =
      (NEW."workspaceId", NEW."projectId", NEW."groupId")
      AND NEW."definitionId" = ANY(template."axisIds")
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      CONSTRAINT = 'inv_variant_option_image_group_axis_check',
      MESSAGE = 'The option image definition is not an axis of the variant group';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_check_option_image_axis
  BEFORE INSERT OR UPDATE ON "InventoryVariantOptionImage"
  FOR EACH ROW EXECUTE FUNCTION inventory_check_option_image_axis();

DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'InventoryVariantOptionImage', 'InventoryVariantMediaExclusion',
    'InventoryVariantMediaPreference', 'InventoryVariantMediaGroupPreference'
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
