BEGIN;
SET LOCAL lock_timeout = '10s';

-- Shared classification identity. Finance can consume it when it has applicable
-- tax rules. No jurisdiction, rate or legal default is implied by a class.
CREATE TABLE "ErpTaxClass" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  code text NOT NULL CHECK (code COLLATE "C" ~ '^[A-Z0-9][A-Z0-9._-]{0,31}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "erp_tax_class_scope_key" UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT "ERP_TAX_CLASS_CODE_CONFLICT" UNIQUE ("projectId", code),
  CONSTRAINT "erp_tax_class_project_fkey" FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

ALTER TABLE "ErpTaxClass" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ErpTaxClass" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "ErpTaxClass"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);

-- Older writers omit these columns. The constant defaults preserve existing
-- availability for every prior article regardless of its position count. A
-- null releasedAt represents the absence of an explicit release record.
ALTER TABLE "InventoryArticle"
  ADD COLUMN "articleType" text NOT NULL DEFAULT 'stock',
  ADD COLUMN lifecycle text NOT NULL DEFAULT 'active',
  ADD COLUMN "salesEnabled" boolean NOT NULL DEFAULT true,
  ADD COLUMN "purchasingEnabled" boolean NOT NULL DEFAULT true,
  ADD COLUMN "stockMode" text NOT NULL DEFAULT 'tracked',
  ADD COLUMN "releasedAt" timestamptz(3),
  ADD COLUMN "internalNote" text,
  ADD COLUMN "releaseDate" date,
  ADD COLUMN "discontinueDate" date,
  ADD COLUMN "successorArticleId" uuid,
  ADD COLUMN "originCountry" text,
  ADD COLUMN "customsCode" text,
  ADD COLUMN "customsSystem" text,
  ADD COLUMN condition text NOT NULL DEFAULT 'unknown',
  ADD COLUMN "taxClassId" uuid,
  ADD CONSTRAINT "inventory_article_type_check" CHECK ("articleType" IN ('stock','packaging','service')),
  ADD CONSTRAINT "inventory_article_lifecycle_check" CHECK (lifecycle IN ('draft','active','discontinued','inactive','archived')),
  ADD CONSTRAINT "inventory_article_stock_mode_check" CHECK (
    "stockMode" IN ('tracked','none') AND ("articleType" <> 'service' OR "stockMode" = 'none')
  ),
  ADD CONSTRAINT "inventory_article_condition_check" CHECK (
    condition IN ('unknown','new','used','b-stock','refurbished','display')
  ),
  ADD CONSTRAINT "inventory_article_origin_check" CHECK ("originCountry" COLLATE "C" ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT "inventory_article_date_order_check" CHECK ("releaseDate" <= "discontinueDate"),
  ADD CONSTRAINT "inventory_article_note_limit_check" CHECK (length("internalNote") <= 4000),
  ADD CONSTRAINT "inventory_article_customs_code_check" CHECK (
    "customsCode" COLLATE "C" ~ '^[A-Z0-9][A-Z0-9 .-]{0,39}$' AND btrim("customsCode") = "customsCode"
  ),
  ADD CONSTRAINT "inventory_article_customs_system_check" CHECK (length(btrim("customsSystem")) BETWEEN 1 AND 40),
  ADD CONSTRAINT "inventory_article_no_self_successor" CHECK ("successorArticleId" <> id),
  ADD CONSTRAINT "inventory_article_successor_fkey" FOREIGN KEY ("workspaceId","projectId","successorArticleId")
    REFERENCES "InventoryArticle" ("workspaceId","projectId",id),
  ADD CONSTRAINT "inventory_article_tax_class_fkey" FOREIGN KEY ("workspaceId","projectId","taxClassId")
    REFERENCES "ErpTaxClass" ("workspaceId","projectId",id);

CREATE INDEX "inventory_article_project_type_idx" ON "InventoryArticle" ("projectId","articleType");
CREATE INDEX "inventory_article_project_lifecycle_idx" ON "InventoryArticle" ("projectId",lifecycle);
CREATE INDEX "inventory_article_project_successor_idx" ON "InventoryArticle" ("projectId","successorArticleId");
CREATE INDEX "inventory_article_project_tax_class_idx" ON "InventoryArticle" ("projectId","taxClassId");

CREATE FUNCTION inventory_check_article_successor() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW."successorArticleId" IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD."successorArticleId" IS NOT DISTINCT FROM NEW."successorArticleId" THEN
      RETURN NEW;
    END IF;
  END IF;
  -- Use the same scoped advisory lock as the article identity and category
  -- workflows. UNION also terminates if manually imported data has a cycle.
  PERFORM public.inventory_lock_identity(NEW."workspaceId", NEW."projectId");
  IF NEW."successorArticleId" = NEW.id OR EXISTS (
    WITH RECURSIVE chain(id, successor_id) AS (
      SELECT article.id, article."successorArticleId"
        FROM public."InventoryArticle" article
       WHERE (article."workspaceId", article."projectId", article.id) =
             (NEW."workspaceId", NEW."projectId", NEW."successorArticleId")
      UNION
      SELECT article.id, article."successorArticleId"
        FROM chain
        JOIN public."InventoryArticle" article ON article.id = chain.successor_id
       WHERE article."workspaceId" = NEW."workspaceId" AND article."projectId" = NEW."projectId"
    )
    SELECT FROM chain WHERE id = NEW.id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      CONSTRAINT = 'INVENTORY_SUCCESSOR_CYCLE', MESSAGE = 'INVENTORY_SUCCESSOR_CYCLE';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER inventory_check_article_successor BEFORE INSERT OR UPDATE OF "successorArticleId" ON "InventoryArticle"
  FOR EACH ROW EXECUTE FUNCTION inventory_check_article_successor();

-- An item-backed line keeps its existing stock-position reference. A typed
-- nonstock line references the article itself. Free-text lines can have neither.
ALTER TABLE "FinanceSaleLine"
  ADD COLUMN "articleId" uuid,
  ADD CONSTRAINT "finance_sale_line_one_article_source_check" CHECK ("itemId" IS NULL OR "articleId" IS NULL),
  ADD CONSTRAINT "finance_sale_line_article_fkey" FOREIGN KEY ("workspaceId","projectId","articleId")
    REFERENCES "InventoryArticle" ("workspaceId","projectId",id);
CREATE INDEX "finance_sale_line_project_article_idx" ON "FinanceSaleLine" ("projectId","articleId");

COMMIT;
