BEGIN;

-- Inventory is project-scoped. Workspace membership alone does not share an article master.
-- Keep every historical row and FK. Enforce identity only on new or changed keys.
CREATE FUNCTION public.inventory_normalize_sku(value text)
RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT translate(btrim(value, E' \t\n\r\f\013'),
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')
$$;

CREATE FUNCTION public.inventory_lookup_key(value text)
RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN canonical COLLATE "C" ~ '^([0-9]{8}|[0-9]{12,14})$'
      THEN 'gtin:' || lpad(canonical, 14, '0')
    ELSE 'code:' || canonical
  END
  FROM (SELECT public.inventory_normalize_sku(value) AS canonical) AS input
$$;

CREATE FUNCTION public.inventory_valid_gtin(value text)
RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT CASE WHEN value COLLATE "C" ~ '^([0-9]{8}|[0-9]{12,14})$' THEN (
    SELECT sum(substr(value, position, 1)::int
      * CASE WHEN (length(value) - position) % 2 = 0 THEN 1 ELSE 3 END) % 10 = 0
    FROM generate_series(1, length(value)) AS digit(position)
  ) ELSE false END
$$;

CREATE TABLE "InventoryUnit" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "code" text NOT NULL CHECK ("code" COLLATE "C" ~ '^[a-z][a-z0-9-]{0,31}$'),
  "label" text NOT NULL CHECK (length(btrim("label")) BETWEEN 1 AND 120),
  "dimension" text NOT NULL CHECK ("dimension" IN ('count', 'length', 'mass', 'volume', 'time', 'package')),
  "factorNumerator" text,
  "factorDenominator" text,
  CONSTRAINT "InventoryUnit_factor_check" CHECK (
    ("dimension" = 'package' AND "factorNumerator" IS NULL AND "factorDenominator" IS NULL)
    OR ("dimension" <> 'package' AND "factorNumerator" IS NOT NULL AND "factorDenominator" IS NOT NULL
      AND "factorNumerator" COLLATE "C" ~ '^[1-9][0-9]{0,17}$'
      AND "factorDenominator" COLLATE "C" ~ '^[1-9][0-9]{0,17}$')
  ),
  PRIMARY KEY ("projectId", "code"),
  UNIQUE ("workspaceId", "projectId", "code"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE
);

ALTER TABLE "InventoryArticle" ADD COLUMN "baseUnitCode" text;
ALTER TABLE "InventoryArticle" ADD CONSTRAINT "InventoryArticle_baseUnitCode_agrees_with_unit"
  CHECK ("baseUnitCode" IS NULL OR "baseUnitCode" = "unit");
ALTER TABLE "InventoryArticle" ADD CONSTRAINT "InventoryArticle_baseUnitCode_fkey"
  FOREIGN KEY ("workspaceId", "projectId", "baseUnitCode")
  REFERENCES "InventoryUnit" ("workspaceId", "projectId", "code");
CREATE INDEX "InventoryArticle_projectId_baseUnitCode_idx" ON "InventoryArticle" ("projectId", "baseUnitCode");

CREATE TABLE "InventoryArticleUnit" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "unitCode" text NOT NULL,
  "roles" text[] NOT NULL CHECK (
    array_ndims("roles") = 1 AND cardinality("roles") BETWEEN 1 AND 3
    AND array_position("roles", NULL) IS NULL
    AND "roles" <@ ARRAY['sale', 'purchase', 'packaging']::text[]
  ),
  "numerator" text NOT NULL CHECK ("numerator" COLLATE "C" ~ '^[1-9][0-9]{0,17}$'),
  "denominator" text NOT NULL CHECK ("denominator" COLLATE "C" ~ '^[1-9][0-9]{0,17}$'),
  PRIMARY KEY ("projectId", "articleId", "unitCode"),
  FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", "id") ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "unitCode")
    REFERENCES "InventoryUnit" ("workspaceId", "projectId", "code")
);
CREATE INDEX "InventoryArticleUnit_projectId_unitCode_idx" ON "InventoryArticleUnit" ("projectId", "unitCode");

CREATE TABLE "InventoryArticleIdentifier" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('gtin', 'ean', 'upc', 'internal_barcode', 'alternate_sku', 'external_code')),
  "value" text NOT NULL CHECK (
    length(public.inventory_normalize_sku("value")) BETWEEN 1 AND 160
    AND public.inventory_normalize_sku("value") COLLATE "C" !~ '[[:cntrl:]]'
  ),
  "unitCode" text,
  FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", "id") ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "unitCode")
    REFERENCES "InventoryUnit" ("workspaceId", "projectId", "code")
);
CREATE INDEX "InventoryArticleIdentifier_projectId_articleId_idx" ON "InventoryArticleIdentifier" ("projectId", "articleId");
CREATE INDEX "InventoryArticleIdentifier_projectId_unitCode_idx" ON "InventoryArticleIdentifier" ("projectId", "unitCode");
-- Only the new, initially empty alternatives table has a unique key across all its rows.
CREATE UNIQUE INDEX "InventoryArticleIdentifier_lookup_key" ON "InventoryArticleIdentifier" (
  "projectId", public.inventory_lookup_key("value")
);

CREATE INDEX "InventoryArticle_sku_normalized_idx" ON "InventoryArticle" (
  "projectId", public.inventory_normalize_sku("sku")
);
CREATE INDEX "InventoryArticle_sku_lookup_idx" ON "InventoryArticle" (
  "projectId", public.inventory_lookup_key("sku")
);
CREATE INDEX "InventoryArticle_ean_lookup_idx" ON "InventoryArticle" (
  "projectId", public.inventory_lookup_key("ean")
) WHERE "ean" IS NOT NULL;

CREATE FUNCTION public.inventory_lock_identity(workspace_id uuid, project_id uuid)
RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF workspace_id IS DISTINCT FROM nullif(current_setting('app.workspace_id', true), '')::uuid
     OR project_id IS DISTINCT FROM nullif(current_setting('app.project_id', true), '')::uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Inventory identity requires the current project scope';
  END IF;
  -- The conflict queries execute after the same advisory lock as scoped().
  -- A fixed transaction snapshot could miss an earlier writer after the lock is acquired.
  IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
    RAISE EXCEPTION USING ERRCODE = '0A000', MESSAGE = 'INVENTORY_IDENTITY_READ_COMMITTED_REQUIRED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(workspace_id::text || ':' || project_id::text, 0));
END;
$$;

CREATE FUNCTION public.inventory_key_conflicts(
  workspace_id uuid, project_id uuid, article_id uuid, code_key text
)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."InventoryArticle" article
    WHERE article."workspaceId" = workspace_id AND article."projectId" = project_id AND article."id" <> article_id
      AND (public.inventory_lookup_key(article."sku") = code_key
        OR (article."ean" IS NOT NULL AND public.inventory_lookup_key(article."ean") = code_key))
  ) OR EXISTS (
    SELECT 1 FROM public."InventoryArticleIdentifier" identifier
    WHERE identifier."workspaceId" = workspace_id AND identifier."projectId" = project_id
      AND identifier."articleId" <> article_id AND public.inventory_lookup_key(identifier."value") = code_key
  )
$$;

CREATE FUNCTION public.inventory_guard_article_identity()
RETURNS trigger
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public
AS $$
DECLARE
  normalized_sku text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF ROW(NEW."id", NEW."workspaceId", NEW."projectId", NEW."sku", NEW."unit", NEW."baseUnitCode")
        IS DISTINCT FROM ROW(OLD."id", OLD."workspaceId", OLD."projectId", OLD."sku", OLD."unit", OLD."baseUnitCode") THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'INVENTORY_IDENTITY_IMMUTABLE',
        CONSTRAINT = 'INVENTORY_IDENTITY_IMMUTABLE';
    END IF;
    IF NEW."ean" IS NOT DISTINCT FROM OLD."ean" OR NEW."ean" IS NULL THEN
      RETURN NEW;
    END IF;
  END IF;

  PERFORM public.inventory_lock_identity(NEW."workspaceId", NEW."projectId");
  IF TG_OP = 'INSERT' THEN
    normalized_sku := public.inventory_normalize_sku(NEW."sku");
    IF length(normalized_sku) NOT BETWEEN 1 AND 160 OR normalized_sku COLLATE "C" ~ '[[:cntrl:]]' THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'INVENTORY_SKU_INVALID',
        CONSTRAINT = 'INVENTORY_SKU_INVALID';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public."InventoryArticle" article
      WHERE article."workspaceId" = NEW."workspaceId" AND article."projectId" = NEW."projectId"
        AND public.inventory_normalize_sku(article."sku") = normalized_sku
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'INVENTORY_SKU_CONFLICT',
        CONSTRAINT = 'INVENTORY_SKU_CONFLICT';
    END IF;
    IF public.inventory_key_conflicts(NEW."workspaceId", NEW."projectId", NEW."id", public.inventory_lookup_key(NEW."sku")) THEN
      RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'INVENTORY_IDENTIFIER_CONFLICT',
        CONSTRAINT = 'INVENTORY_IDENTIFIER_CONFLICT';
    END IF;
  END IF;

  IF NEW."ean" IS NOT NULL THEN
    IF NOT public.inventory_valid_gtin(NEW."ean") THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'INVENTORY_GTIN_INVALID',
        CONSTRAINT = 'INVENTORY_GTIN_INVALID';
    END IF;
    IF public.inventory_key_conflicts(NEW."workspaceId", NEW."projectId", NEW."id", public.inventory_lookup_key(NEW."ean")) THEN
      RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'INVENTORY_IDENTIFIER_CONFLICT',
        CONSTRAINT = 'INVENTORY_IDENTIFIER_CONFLICT';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER inventory_guard_article_identity
BEFORE INSERT OR UPDATE OF "id", "workspaceId", "projectId", "sku", "unit", "baseUnitCode", "ean"
ON "InventoryArticle"
FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_article_identity();

CREATE FUNCTION public.inventory_guard_alternate_identifier()
RETURNS trigger
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public
AS $$
DECLARE
  lookup_key text := public.inventory_lookup_key(NEW."value");
BEGIN
  IF TG_OP = 'UPDATE'
      AND ROW(NEW."id", NEW."workspaceId", NEW."projectId", NEW."articleId")
        IS DISTINCT FROM ROW(OLD."id", OLD."workspaceId", OLD."projectId", OLD."articleId") THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'INVENTORY_IDENTITY_IMMUTABLE',
      CONSTRAINT = 'INVENTORY_IDENTITY_IMMUTABLE';
  END IF;
  IF NEW."kind" IN ('gtin', 'ean', 'upc') AND (
    NOT public.inventory_valid_gtin(NEW."value")
    OR (NEW."kind" = 'ean' AND length(NEW."value") NOT IN (8, 13))
    OR (NEW."kind" = 'upc' AND length(NEW."value") <> 12)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'INVENTORY_GTIN_INVALID',
      CONSTRAINT = 'INVENTORY_GTIN_INVALID';
  END IF;
  PERFORM public.inventory_lock_identity(NEW."workspaceId", NEW."projectId");
  IF public.inventory_key_conflicts(NEW."workspaceId", NEW."projectId", NEW."articleId", lookup_key)
    OR EXISTS (
      SELECT 1 FROM public."InventoryArticleIdentifier" identifier
      WHERE identifier."workspaceId" = NEW."workspaceId" AND identifier."projectId" = NEW."projectId"
        AND identifier."id" <> NEW."id" AND public.inventory_lookup_key(identifier."value") = lookup_key
    )
  THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'INVENTORY_IDENTIFIER_CONFLICT',
      CONSTRAINT = 'INVENTORY_IDENTIFIER_CONFLICT';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER inventory_guard_alternate_identifier
BEFORE INSERT OR UPDATE
ON "InventoryArticleIdentifier"
FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_alternate_identifier();

DO $$
DECLARE
  target text;
  scope_rule text := $rule$"workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid$rule$;
BEGIN
  FOREACH target IN ARRAY ARRAY['InventoryUnit', 'InventoryArticleUnit', 'InventoryArticleIdentifier'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', target);
    EXECUTE format('CREATE POLICY tenant ON %I USING (%s) WITH CHECK (%s)', target, scope_rule, scope_rule);
  END LOOP;
END;
$$;

COMMIT;
