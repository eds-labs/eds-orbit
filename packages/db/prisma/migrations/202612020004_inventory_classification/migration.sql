BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "InventoryItemGroup" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "groupNumber" text NOT NULL DEFAULT '',
  "name" text NOT NULL CHECK (length(btrim("name")) BETWEEN 1 AND 160),
  "description" text CHECK (length("description") <= 4000),
  "active" boolean NOT NULL DEFAULT true,
  "sortOrder" integer NOT NULL DEFAULT 0 CHECK ("sortOrder" BETWEEN 0 AND 10000),
  "version" integer NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("workspaceId", "projectId", "id"),
  CONSTRAINT "INVENTORY_ITEM_GROUP_NUMBER_CONFLICT" UNIQUE ("projectId", "groupNumber"),
  CONSTRAINT "InventoryItemGroup_groupNumber_check"
    CHECK ("groupNumber" COLLATE "C" ~ '^[A-Z0-9][A-Z0-9._-]{0,31}$')
);
CREATE INDEX "InventoryItemGroup_projectId_sortOrder_id_idx"
  ON "InventoryItemGroup" ("projectId", "sortOrder", "id");

-- A domain names the entity that may use a tag. Future owners can reuse the
-- vocabulary and add their own typed assignment table and access policy.
CREATE TABLE "ErpTag" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "domain" text NOT NULL CHECK (length("domain") <= 80 AND "domain" COLLATE "C" ~ '^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$'),
  "name" text NOT NULL CHECK (length("name") BETWEEN 1 AND 60 AND "name" COLLATE "C" !~ '[[:cntrl:]]'),
  "color" text NOT NULL CHECK ("color" IN ('gray', 'blue', 'green', 'yellow', 'orange', 'red', 'purple', 'pink')),
  "description" text CHECK (length("description") <= 4000),
  "active" boolean NOT NULL DEFAULT true,
  "version" integer NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("workspaceId", "projectId", "domain", "id")
);
CREATE UNIQUE INDEX "ERP_TAG_NAME_CONFLICT"
  ON "ErpTag" ("projectId", "domain", lower("name"));

CREATE TABLE "InventoryArticleTag" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "tagId" uuid NOT NULL,
  "domain" text NOT NULL DEFAULT 'inventory.article' CHECK ("domain" = 'inventory.article'),
  PRIMARY KEY ("projectId", "articleId", "tagId"),
  CONSTRAINT "InventoryArticleTag_tag_fkey" FOREIGN KEY ("workspaceId", "projectId", "domain", "tagId")
    REFERENCES "ErpTag" ("workspaceId", "projectId", "domain", "id") ON DELETE NO ACTION
);
CREATE INDEX "InventoryArticleTag_projectId_tagId_articleId_idx"
  ON "InventoryArticleTag" ("projectId", "tagId", "articleId");

DO $$
DECLARE
  relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['InventoryItemGroup', 'InventoryArticleTag'] LOOP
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

ALTER TABLE "ErpTag" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ErpTag" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "ErpTag"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
     AND "domain" = 'inventory.article')
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
     AND "domain" = 'inventory.article');

CREATE FUNCTION public.inventory_guard_item_group()
RETURNS trigger
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public
AS $$
DECLARE
  suffix text;
BEGIN
  PERFORM public.inventory_lock_identity(NEW."workspaceId", NEW."projectId");
  IF TG_OP = 'UPDATE' THEN
    IF ROW(OLD.id, OLD."workspaceId", OLD."projectId") IS DISTINCT FROM
       ROW(NEW.id, NEW."workspaceId", NEW."projectId") THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'INVENTORY_ITEM_GROUP_IDENTITY_IMMUTABLE',
        CONSTRAINT = 'INVENTORY_ITEM_GROUP_IDENTITY_IMMUTABLE';
    END IF;
    NEW."version" := OLD."version" + 1;
    NEW."createdAt" := OLD."createdAt";
    NEW."updatedAt" := clock_timestamp();
  ELSIF NEW."groupNumber" = '' THEN
    -- Follow category numbering: take the first free suffix in this project,
    -- including numbers explicitly reserved by a user, under the Inventory lock.
    WITH used AS MATERIALIZED (
      SELECT substring("groupNumber", 4)::bigint AS value
      FROM public."InventoryItemGroup"
      WHERE ("workspaceId", "projectId") = (NEW."workspaceId", NEW."projectId")
        AND "groupNumber" COLLATE "C" ~ '^WG-([0-9]{6}|[1-9][0-9]{6,8})$'
    ), candidates AS (
      SELECT 1::bigint AS value
      UNION
      SELECT value + 1 FROM used
    )
    SELECT min(candidates.value)::text INTO suffix FROM candidates
    WHERE NOT EXISTS (SELECT 1 FROM used WHERE used.value = candidates.value);
    NEW."groupNumber" := 'WG-' || lpad(suffix, greatest(length(suffix), 6), '0');
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER inventory_guard_item_group BEFORE INSERT OR UPDATE ON "InventoryItemGroup"
FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_item_group();

CREATE FUNCTION public.erp_guard_tag()
RETURNS trigger
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM public.inventory_lock_identity(NEW."workspaceId", NEW."projectId");
  IF TG_OP = 'UPDATE' THEN
    IF ROW(OLD.id, OLD."workspaceId", OLD."projectId", OLD."domain") IS DISTINCT FROM
       ROW(NEW.id, NEW."workspaceId", NEW."projectId", NEW."domain") THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'ERP_TAG_IDENTITY_IMMUTABLE',
        CONSTRAINT = 'ERP_TAG_IDENTITY_IMMUTABLE';
    END IF;
    NEW."version" := OLD."version" + 1;
    NEW."createdAt" := OLD."createdAt";
    NEW."updatedAt" := clock_timestamp();
  END IF;
  NEW."name" := regexp_replace(
    btrim(translate(NEW."name", chr(9) || chr(10) || chr(11) || chr(12) || chr(13), '     ')),
    ' +', ' ', 'g'
  );
  RETURN NEW;
END $$;

CREATE TRIGGER erp_guard_tag BEFORE INSERT OR UPDATE ON "ErpTag"
FOR EACH ROW EXECUTE FUNCTION public.erp_guard_tag();

CREATE FUNCTION public.inventory_guard_item_group_assignment()
RETURNS trigger
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW."itemGroupId" IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."itemGroupId" IS NOT DISTINCT FROM OLD."itemGroupId" THEN
    RETURN NEW;
  END IF;

  PERFORM public.inventory_lock_identity(NEW."workspaceId", NEW."projectId");
  IF EXISTS (
    SELECT 1 FROM public."InventoryItemGroup" item_group
    WHERE (item_group."workspaceId", item_group."projectId", item_group.id) =
          (NEW."workspaceId", NEW."projectId", NEW."itemGroupId")
      AND NOT item_group."active"
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'INVENTORY_ITEM_GROUP_INACTIVE',
      CONSTRAINT = 'INVENTORY_ITEM_GROUP_INACTIVE';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.inventory_guard_article_tag_assignment()
RETURNS trigger
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM public.inventory_lock_identity(NEW."workspaceId", NEW."projectId");
  IF EXISTS (
    SELECT 1 FROM public."ErpTag" tag
    WHERE (tag."workspaceId", tag."projectId", tag."domain", tag.id) =
          (NEW."workspaceId", NEW."projectId", NEW."domain", NEW."tagId")
      AND NOT tag."active"
  ) AND NOT EXISTS (
    SELECT 1 FROM public."InventoryArticleTag" assignment
    WHERE (assignment."workspaceId", assignment."projectId", assignment."articleId", assignment."tagId") =
          (NEW."workspaceId", NEW."projectId", NEW."articleId", NEW."tagId")
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'INVENTORY_ARTICLE_TAG_INACTIVE',
      CONSTRAINT = 'INVENTORY_ARTICLE_TAG_INACTIVE';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER inventory_guard_article_tag_assignment
BEFORE INSERT ON "InventoryArticleTag"
FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_article_tag_assignment();

-- Acquire locks on existing relations only after preparing the new tables.
-- A lock wait on the article table therefore does not hold a write-conflicting
-- lock on Project. The nullable article column requires no historical backfill.
ALTER TABLE "InventoryArticle"
  ADD COLUMN "itemGroupId" uuid,
  ADD CONSTRAINT "InventoryArticle_itemGroup_fkey" FOREIGN KEY ("workspaceId", "projectId", "itemGroupId")
    REFERENCES "InventoryItemGroup" ("workspaceId", "projectId", "id") ON DELETE NO ACTION;
CREATE INDEX "InventoryArticle_projectId_itemGroupId_idx"
  ON "InventoryArticle" ("projectId", "itemGroupId");
CREATE TRIGGER inventory_guard_item_group_assignment
BEFORE INSERT OR UPDATE OF "itemGroupId" ON "InventoryArticle"
FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_item_group_assignment();

ALTER TABLE "InventoryArticleTag"
  ADD CONSTRAINT "InventoryArticleTag_article_fkey" FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", "id") ON DELETE CASCADE;
ALTER TABLE "InventoryItemGroup"
  ADD CONSTRAINT "InventoryItemGroup_project_fkey" FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE;
ALTER TABLE "ErpTag"
  ADD CONSTRAINT "ErpTag_project_fkey" FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE;

COMMIT;
