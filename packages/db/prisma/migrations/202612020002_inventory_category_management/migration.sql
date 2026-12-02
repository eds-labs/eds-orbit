BEGIN;
SET LOCAL row_security = off;
SET LOCAL lock_timeout = '10s';

-- Freeze both sides of the taxonomy during validation and backfill. The migration
-- role must see every project. Existing invalid structures require owner review.
LOCK TABLE "InventoryCategory", "InventoryArticleCategory" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "InventoryCategory" WHERE "sortOrder" NOT BETWEEN 0 AND 10000) THEN
    RAISE EXCEPTION 'Existing category sort orders are outside the Inventory API range; run the category preflight';
  END IF;
  IF EXISTS (
    WITH RECURSIVE rooted AS (
      SELECT "workspaceId", "projectId", id FROM "InventoryCategory" WHERE "parentId" IS NULL
      UNION ALL
      SELECT child."workspaceId", child."projectId", child.id
      FROM "InventoryCategory" child
      JOIN rooted parent ON (child."workspaceId", child."projectId", child."parentId") =
                           (parent."workspaceId", parent."projectId", parent.id)
    )
    SELECT 1 FROM "InventoryCategory" category
    WHERE NOT EXISTS (SELECT 1 FROM rooted WHERE rooted.id = category.id)
  ) THEN
    RAISE EXCEPTION 'Existing category hierarchy does not reach a root; run the category preflight';
  END IF;
END $$;

ALTER TABLE "InventoryCategory"
  ADD COLUMN "categoryNumber" text NOT NULL DEFAULT '',
  ADD COLUMN "active" boolean NOT NULL DEFAULT true,
  ADD COLUMN "version" integer NOT NULL DEFAULT 1 CHECK ("version" > 0),
  ADD COLUMN "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Previous schema had neither a category number nor historical timestamps.
-- Give every project deterministic numbers and record the introduction time.
WITH numbered AS (
  SELECT id, row_number() OVER (PARTITION BY "projectId" ORDER BY "sortOrder", id)::text AS suffix
  FROM "InventoryCategory"
)
UPDATE "InventoryCategory" category
SET "categoryNumber" = 'CAT-' || lpad(numbered.suffix, greatest(length(numbered.suffix), 6), '0')
FROM numbered WHERE category.id = numbered.id;

ALTER TABLE "InventoryCategory"
  ADD CONSTRAINT "InventoryCategory_categoryNumber_check"
    CHECK ("categoryNumber" COLLATE "C" ~ '^[A-Z0-9][A-Z0-9._-]{0,31}$'),
  ADD CONSTRAINT "InventoryCategory_sortOrder_check" CHECK ("sortOrder" BETWEEN 0 AND 10000),
  ADD CONSTRAINT "INVENTORY_CATEGORY_NUMBER_CONFLICT" UNIQUE ("projectId", "categoryNumber");

ALTER TABLE "InventoryArticleCategory" ADD COLUMN "isPrimary" boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "InventoryArticleCategory_one_primary"
  ON "InventoryArticleCategory" ("projectId", "articleId") WHERE "isPrimary";

-- An individual category cannot remove memberships implicitly. The article and
-- project ownership cascades continue to remove their own data when deleted.
ALTER TABLE "InventoryArticleCategory"
  DROP CONSTRAINT "InventoryArticleCategory_workspaceId_projectId_categoryId_fkey",
  ADD CONSTRAINT "InventoryArticleCategory_workspaceId_projectId_categoryId_fkey"
    FOREIGN KEY ("workspaceId", "projectId", "categoryId")
    REFERENCES "InventoryCategory" ("workspaceId", "projectId", id) ON DELETE NO ACTION;

-- The existing scoped, invoker-rights RLS policies remain authoritative.
-- An absent category produces NULL. Traversal has no fixed business depth.
CREATE FUNCTION public.inventory_category_effective_active(workspace_id uuid, project_id uuid, category_id uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, public
AS $$
  WITH RECURSIVE ancestors AS (
    SELECT id, "parentId", active FROM public."InventoryCategory"
    WHERE ("workspaceId", "projectId", id) = (workspace_id, project_id, category_id)
    UNION
    SELECT parent.id, parent."parentId", parent.active
    FROM public."InventoryCategory" parent JOIN ancestors ON parent.id = ancestors."parentId"
    WHERE (parent."workspaceId", parent."projectId") = (workspace_id, project_id)
  )
  SELECT bool_and(active) FROM ancestors
$$;

CREATE FUNCTION public.inventory_guard_category()
RETURNS trigger
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public
AS $$
DECLARE
  suffix text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF ROW(OLD.id, OLD."workspaceId", OLD."projectId") IS DISTINCT FROM
       ROW(NEW.id, NEW."workspaceId", NEW."projectId") THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'INVENTORY_CATEGORY_IDENTITY_IMMUTABLE',
        CONSTRAINT = 'INVENTORY_CATEGORY_IDENTITY_IMMUTABLE';
    END IF;
    NEW."version" := OLD."version" + 1;
    NEW."createdAt" := OLD."createdAt";
    NEW."updatedAt" := clock_timestamp();
  END IF;

  -- Same transaction lock and fresh-snapshot rule as all existing Inventory writes.
  PERFORM public.inventory_lock_identity(NEW."workspaceId", NEW."projectId");
  IF NEW."parentId" IS NOT NULL AND EXISTS (
    WITH RECURSIVE ancestors AS (
      SELECT NEW."parentId" AS id
      UNION
      SELECT parent."parentId"
      FROM public."InventoryCategory" parent JOIN ancestors ON parent.id = ancestors.id
      WHERE (parent."workspaceId", parent."projectId") = (NEW."workspaceId", NEW."projectId")
        AND parent."parentId" IS NOT NULL
    )
    SELECT 1 FROM ancestors WHERE ancestors.id = NEW.id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'INVENTORY_CATEGORY_CYCLE',
      CONSTRAINT = 'INVENTORY_CATEGORY_CYCLE';
  END IF;

  -- The empty default keeps old binary INSERTs compatible. The first free
  -- positive suffix allows manually reserved numbers without exhausting a period
  -- or maintaining a second numbering system. The unique constraint also covers
  -- explicit numbers. Number edits may release a previous number for reuse.
  IF TG_OP = 'INSERT' AND NEW."categoryNumber" = '' THEN
    WITH used AS MATERIALIZED (
      SELECT substring("categoryNumber", 5)::bigint AS value
      FROM public."InventoryCategory"
      WHERE ("workspaceId", "projectId") = (NEW."workspaceId", NEW."projectId")
        AND "categoryNumber" COLLATE "C" ~ '^CAT-([0-9]{6}|[1-9][0-9]{6,8})$'
    ), candidates AS (
      SELECT 1::bigint AS value
      UNION
      SELECT value + 1 FROM used
    )
    SELECT min(candidates.value)::text INTO suffix FROM candidates
    WHERE NOT EXISTS (SELECT 1 FROM used WHERE used.value = candidates.value);
    NEW."categoryNumber" := 'CAT-' || lpad(suffix, greatest(length(suffix), 6), '0');
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER inventory_guard_category BEFORE INSERT OR UPDATE ON "InventoryCategory"
FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_category();

CREATE FUNCTION public.inventory_guard_category_assignment()
RETURNS trigger
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF ROW(OLD."workspaceId", OLD."projectId", OLD."articleId", OLD."categoryId") IS DISTINCT FROM
       ROW(NEW."workspaceId", NEW."projectId", NEW."articleId", NEW."categoryId") THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'INVENTORY_CATEGORY_ASSIGNMENT_IMMUTABLE',
        CONSTRAINT = 'INVENTORY_CATEGORY_ASSIGNMENT_IMMUTABLE';
    END IF;
    -- Keep archived links and an existing primary editable or removable.
    IF NOT NEW."isPrimary" OR OLD."isPrimary" THEN
      RETURN NEW;
    END IF;
  END IF;

  PERFORM public.inventory_lock_identity(NEW."workspaceId", NEW."projectId");
  -- A legacy replace-all writer can insert retained rows with ON CONFLICT DO
  -- NOTHING. The membership PK still rejects a plain duplicate insert.
  IF TG_OP = 'INSERT' AND NOT NEW."isPrimary" AND EXISTS (
    SELECT 1 FROM public."InventoryArticleCategory" membership
    WHERE (membership."workspaceId", membership."projectId", membership."articleId", membership."categoryId") =
          (NEW."workspaceId", NEW."projectId", NEW."articleId", NEW."categoryId")
  ) THEN
    RETURN NEW;
  END IF;
  IF public.inventory_category_effective_active(NEW."workspaceId", NEW."projectId", NEW."categoryId") IS FALSE THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'INVENTORY_CATEGORY_INACTIVE',
      CONSTRAINT = 'INVENTORY_CATEGORY_INACTIVE';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER inventory_guard_category_assignment BEFORE INSERT OR UPDATE ON "InventoryArticleCategory"
FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_category_assignment();

COMMIT;
