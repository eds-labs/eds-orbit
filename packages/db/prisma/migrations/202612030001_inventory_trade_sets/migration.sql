BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "InventoryArticle"
  DROP CONSTRAINT "inventory_article_type_check",
  ADD CONSTRAINT "inventory_article_type_check" CHECK ("articleType" IN ('stock','packaging','service','bundle')),
  ADD CONSTRAINT "inventory_bundle_article_settings_check" CHECK (
    "articleType" <> 'bundle' OR ("stockMode" = 'none' AND NOT "purchasingEnabled"
      AND "baseUnitCode" IS NOT DISTINCT FROM 'piece')
  );

CREATE TABLE "InventorySetDefinition" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" text NOT NULL,
  CONSTRAINT inventory_set_definition_scope_key UNIQUE ("workspaceId","projectId",id,"articleId"),
  CONSTRAINT inventory_set_definition_article_key UNIQUE ("projectId","articleId"),
  FOREIGN KEY ("workspaceId","projectId","articleId")
    REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE
);

CREATE TABLE "InventorySetVersion" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "definitionId" uuid NOT NULL,
  version int NOT NULL CHECK (version > 0),
  revision int NOT NULL DEFAULT 1 CHECK (revision > 0),
  description text CHECK (length(description) <= 800),
  "validFrom" date,
  "validUntil" date CHECK ("validUntil" >= "validFrom"),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" text NOT NULL,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedBy" text NOT NULL,
  "activatedAt" timestamptz(3),
  "activatedBy" text,
  CHECK (("activatedAt" IS NULL) = ("activatedBy" IS NULL) AND ("activatedAt" IS NULL) = ("validFrom" IS NULL)),
  CONSTRAINT inventory_set_version_scope_key UNIQUE ("workspaceId","projectId",id,"articleId"),
  CONSTRAINT inventory_set_version_number_key UNIQUE ("projectId","articleId",version),
  FOREIGN KEY ("workspaceId","projectId","definitionId","articleId")
    REFERENCES "InventorySetDefinition" ("workspaceId","projectId",id,"articleId") ON DELETE CASCADE
);
CREATE UNIQUE INDEX inventory_set_single_draft_idx ON "InventorySetVersion" ("projectId","articleId") WHERE "activatedAt" IS NULL;

CREATE TABLE "InventorySetComponent" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "setArticleId" uuid NOT NULL,
  "versionId" uuid NOT NULL,
  "articleId" uuid NOT NULL CHECK ("articleId" <> "setArticleId"),
  quantity text NOT NULL CHECK (quantity COLLATE "C" ~ '^(0|[1-9][0-9]{0,8})(\.[0-9]{1,9})?$' AND quantity::numeric > 0),
  "unitCode" text NOT NULL CHECK ("unitCode" COLLATE "C" ~ '^[a-z][a-z0-9-]{0,31}$'),
  "baseUnitCode" text NOT NULL CHECK ("baseUnitCode" COLLATE "C" ~ '^[a-z][a-z0-9-]{0,31}$'),
  "quantityPerSet" int NOT NULL CHECK ("quantityPerSet" > 0),
  "sortOrder" int NOT NULL CHECK ("sortOrder" BETWEEN 0 AND 99),
  note text CHECK (length(note) <= 800),
  CONSTRAINT inventory_set_component_article_key UNIQUE ("projectId","versionId","articleId"),
  FOREIGN KEY ("workspaceId","projectId","versionId","setArticleId")
    REFERENCES "InventorySetVersion" ("workspaceId","projectId",id,"articleId") ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","articleId")
    REFERENCES "InventoryArticle" ("workspaceId","projectId",id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX inventory_set_component_reverse_idx ON "InventorySetComponent" ("projectId","articleId","versionId");
CREATE INDEX inventory_set_component_order_idx ON "InventorySetComponent" ("projectId","versionId","sortOrder");

DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['InventorySetDefinition','InventorySetVersion','InventorySetComponent'] LOOP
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

CREATE FUNCTION inventory_check_set_roles() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_TABLE_NAME = 'InventoryArticle' THEN
    IF OLD."articleType" IS DISTINCT FROM NEW."articleType"
      AND 'bundle' IN (OLD."articleType", NEW."articleType") THEN
      RAISE EXCEPTION 'INVENTORY_BUNDLE_TYPE_IMMUTABLE' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'InventorySetDefinition' THEN
    IF NOT EXISTS (SELECT FROM public."InventoryArticle" a
      WHERE (a."workspaceId",a."projectId",a.id) = (NEW."workspaceId",NEW."projectId",NEW."articleId")
        AND a."articleType" = 'bundle') THEN
      RAISE EXCEPTION 'INVENTORY_BUNDLE_ARTICLE_REQUIRED' USING ERRCODE = '23514';
    END IF;
  ELSIF EXISTS (SELECT FROM public."InventoryArticle" a
    WHERE (a."workspaceId",a."projectId",a.id) = (NEW."workspaceId",NEW."projectId",NEW."articleId")
      AND a."articleType" = 'bundle') THEN
    RAISE EXCEPTION 'INVENTORY_BUNDLE_PHYSICAL_POSITION' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_bundle_article_role BEFORE UPDATE OF "articleType" ON "InventoryArticle"
  FOR EACH ROW EXECUTE FUNCTION inventory_check_set_roles();
CREATE TRIGGER inventory_bundle_definition_role BEFORE INSERT ON "InventorySetDefinition"
  FOR EACH ROW EXECUTE FUNCTION inventory_check_set_roles();
CREATE TRIGGER inventory_bundle_position_role BEFORE INSERT OR UPDATE OF "articleId" ON "FinanceStockItem"
  FOR EACH ROW EXECUTE FUNCTION inventory_check_set_roles();
CREATE TRIGGER inventory_bundle_variant_role BEFORE INSERT OR UPDATE OF "articleId" ON "InventoryVariant"
  FOR EACH ROW EXECUTE FUNCTION inventory_check_set_roles();

CREATE FUNCTION inventory_check_set_version() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."activatedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'INVENTORY_BOM_DRAFT_REQUIRED' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD."activatedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'INVENTORY_BOM_IMMUTABLE' USING ERRCODE = '23514';
    END IF;
    IF NEW."activatedAt" IS NOT NULL AND NOT EXISTS (SELECT FROM public."InventorySetComponent" c
      WHERE (c."workspaceId",c."projectId",c."versionId") = (NEW."workspaceId",NEW."projectId",NEW.id)) THEN
      RAISE EXCEPTION 'INVENTORY_BOM_EMPTY' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_set_version_immutable BEFORE INSERT OR UPDATE ON "InventorySetVersion"
  FOR EACH ROW EXECUTE FUNCTION inventory_check_set_version();

CREATE FUNCTION inventory_check_set_component() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT FROM public."InventorySetVersion" v
      WHERE (v."workspaceId",v."projectId",v.id,v."articleId") = (OLD."workspaceId",OLD."projectId",OLD."versionId",OLD."setArticleId")
        AND v."activatedAt" IS NOT NULL) THEN
      RAISE EXCEPTION 'INVENTORY_BOM_IMMUTABLE' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF EXISTS (SELECT FROM public."InventorySetVersion" v
    WHERE (v."workspaceId",v."projectId",v.id,v."articleId") = (NEW."workspaceId",NEW."projectId",NEW."versionId",NEW."setArticleId")
      AND v."activatedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'INVENTORY_BOM_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT FROM public."InventoryArticle" a
    WHERE (a."workspaceId",a."projectId",a.id) = (NEW."workspaceId",NEW."projectId",NEW."articleId")
      AND a."articleType" IN ('stock','packaging') AND a."stockMode" = 'tracked') THEN
    RAISE EXCEPTION 'INVENTORY_BOM_COMPONENT_INELIGIBLE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_set_component_immutable BEFORE INSERT OR DELETE ON "InventorySetComponent"
  FOR EACH ROW EXECUTE FUNCTION inventory_check_set_component();

-- All display and commitment position lookups share the same location and balance rule.
CREATE FUNCTION inventory_set_stock(workspace uuid, project uuid, recipe uuid, warehouse text)
RETURNS TABLE("articleId" uuid, "itemId" uuid, "onHand" int, reserved int, available int, "possibleSets" int)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT c."articleId", eligible.id, COALESCE(eligible."onHand", 0), COALESCE(eligible.reserved, 0),
    GREATEST(COALESCE(eligible."onHand" - eligible.reserved, 0), 0),
    GREATEST(COALESCE(eligible."onHand" - eligible.reserved, 0), 0) / c."quantityPerSet"
  FROM public."InventorySetComponent" c
  JOIN public."InventoryArticle" a ON (a."workspaceId",a."projectId",a.id) = (c."workspaceId",c."projectId",c."articleId")
  LEFT JOIN LATERAL (
    SELECT min(s.id::text)::uuid AS id, max(s."onHand") AS "onHand", max(s.reserved) AS reserved
    FROM public."FinanceStockItem" s
    WHERE (s."workspaceId",s."projectId",s."articleId",s.location) = (c."workspaceId",c."projectId",c."articleId",warehouse)
      AND a."stockMode" = 'tracked' AND a."articleType" IN ('stock','packaging')
      AND a.lifecycle IN ('active','discontinued')
    HAVING count(*) = 1
  ) eligible ON true
  WHERE c."workspaceId" = workspace AND c."projectId" = project AND c."versionId" = recipe
  ORDER BY c."sortOrder";
$$;

ALTER TABLE "FinanceSaleOffer" ADD COLUMN "setSnapshots" jsonb;
ALTER TABLE "FinanceSaleLine"
  ADD COLUMN "setVersionId" uuid,
  ADD COLUMN "setSnapshot" jsonb,
  ADD CONSTRAINT finance_sale_set_shape_check CHECK (
    ("setVersionId" IS NULL AND "setSnapshot" IS NULL) OR
    ("setVersionId" IS NOT NULL AND "setSnapshot" IS NOT NULL AND "articleId" IS NOT NULL AND "itemId" IS NULL
      AND jsonb_typeof("setSnapshot") = 'object'
      AND ("setSnapshot"->>'versionId') IS NOT DISTINCT FROM "setVersionId"::text
      AND ("setSnapshot"->>'articleId') IS NOT DISTINCT FROM "articleId"::text)
  ),
  ADD CONSTRAINT finance_sale_set_version_fkey FOREIGN KEY ("workspaceId","projectId","setVersionId","articleId")
    REFERENCES "InventorySetVersion" ("workspaceId","projectId",id,"articleId") DEFERRABLE INITIALLY DEFERRED;

CREATE FUNCTION inventory_check_set_sale() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE is_bundle boolean;
BEGIN
  IF TG_TABLE_NAME = 'FinanceSaleOffer' THEN
    IF OLD."setSnapshots" IS DISTINCT FROM NEW."setSnapshots"
      OR (OLD."setSnapshots" IS NOT NULL AND OLD.snapshot IS DISTINCT FROM NEW.snapshot) THEN
      RAISE EXCEPTION 'SALE_BUNDLE_SNAPSHOT_IMMUTABLE' USING ERRCODE = '23514';
    END IF;
    IF NEW."setSnapshots" IS NOT NULL AND NEW."acceptedAt" IS DISTINCT FROM OLD."acceptedAt"
      AND current_setting('app.inventory_bundles_v1', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'SALE_BUNDLE_RUNTIME_REQUIRED' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD."setSnapshot" IS DISTINCT FROM NEW."setSnapshot" OR OLD."setVersionId" IS DISTINCT FROM NEW."setVersionId"
      OR (OLD."setVersionId" IS NOT NULL AND NEW."articleId" IS DISTINCT FROM OLD."articleId") THEN
      RAISE EXCEPTION 'SALE_BUNDLE_SNAPSHOT_IMMUTABLE' USING ERRCODE = '23514';
    END IF;
    IF NEW."setVersionId" IS NULL THEN RETURN NEW; END IF;
  ELSE
    SELECT EXISTS (SELECT FROM public."InventoryArticle" a
      WHERE (a."workspaceId",a."projectId",a.id) = (NEW."workspaceId",NEW."projectId",NEW."articleId")
        AND a."articleType" = 'bundle') INTO is_bundle;
    IF is_bundle <> (NEW."setVersionId" IS NOT NULL) OR (NEW."setVersionId" IS NOT NULL AND NOT EXISTS (
      SELECT FROM public."InventorySetVersion" v WHERE (v."workspaceId",v."projectId",v.id,v."articleId") =
        (NEW."workspaceId",NEW."projectId",NEW."setVersionId",NEW."articleId") AND v."activatedAt" IS NOT NULL)) THEN
      RAISE EXCEPTION 'SALE_BUNDLE_SNAPSHOT_REQUIRED' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."setVersionId" IS NOT NULL AND current_setting('app.inventory_bundles_v1', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'SALE_BUNDLE_RUNTIME_REQUIRED' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_set_offer_immutable BEFORE UPDATE OF "setSnapshots",snapshot,"acceptedAt" ON "FinanceSaleOffer"
  FOR EACH ROW EXECUTE FUNCTION inventory_check_set_sale();
CREATE TRIGGER inventory_set_sale_immutable BEFORE INSERT OR UPDATE ON "FinanceSaleLine"
  FOR EACH ROW EXECUTE FUNCTION inventory_check_set_sale();
COMMIT;
