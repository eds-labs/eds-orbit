BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "SalesPriceRule"
  ADD COLUMN "variantGroupId" uuid,
  ADD CONSTRAINT sales_price_rule_variant_group_fk
    FOREIGN KEY ("workspaceId", "projectId", "variantGroupId")
    REFERENCES "InventoryVariantGroup" ("workspaceId", "projectId", id)
    DEFERRABLE INITIALLY DEFERRED;

DO $$
DECLARE shape_constraint text;
BEGIN
  SELECT conname INTO STRICT shape_constraint
    FROM pg_constraint
   WHERE conrelid = '"SalesPriceRule"'::regclass
     AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%assignment%'
     AND pg_get_constraintdef(oid) LIKE '%articleId%';
  EXECUTE format('ALTER TABLE "SalesPriceRule" DROP CONSTRAINT %I', shape_constraint);
END $$;

ALTER TABLE "SalesPriceRule" ADD CONSTRAINT sales_price_rule_subject_shape CHECK (
  ("variantGroupId" IS NULL AND (
    (kind = 'assignment' AND scope IN ('customer','group') AND "articleId" IS NULL AND "unitCode" IS NULL)
    OR (kind = 'price' AND scope IN ('list','customer','group') AND "articleId" IS NOT NULL AND "unitCode" IS NOT NULL)
    OR (kind IN ('retail','floor') AND scope = 'standard' AND "articleId" IS NOT NULL AND "unitCode" IS NOT NULL)
    OR (kind = 'discount' AND scope = 'customer' AND ("articleId" IS NOT NULL OR "unitCode" IS NULL))
  ))
  OR ("variantGroupId" IS NOT NULL AND "articleId" IS NULL AND "unitCode" IS NOT NULL AND (
    (kind = 'price' AND scope = 'list') OR (kind IN ('retail','floor') AND scope = 'standard')
  ))
);

CREATE INDEX sales_price_rule_variant_group_idx
  ON "SalesPriceRule" ("projectId", "variantGroupId", currency, kind)
  WHERE "variantGroupId" IS NOT NULL;

CREATE TABLE "SalesVariantPricePolicyRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "variantGroupId" uuid NOT NULL,
  "listId" uuid,
  kind text NOT NULL CHECK (kind IN ('price','floor','retail')),
  currency text NOT NULL CHECK (currency IN ('EUR','USD','GBP','CHF','USDC')),
  mode text NOT NULL CHECK (mode IN ('inherit','override','exclude')),
  version int NOT NULL CHECK (version > 0),
  "validFrom" date NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[a-f0-9]{64}$'),
  "recordedBy" text NOT NULL,
  "recordedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  CHECK ((kind = 'price') = ("listId" IS NOT NULL)),
  CONSTRAINT "SalesVariantPricePolicyRevision_projectId_articleId_curren_key" UNIQUE NULLS NOT DISTINCT ("projectId", "articleId", currency, kind, "listId", version),
  UNIQUE ("projectId", "requestId"),
  FOREIGN KEY ("workspaceId", "projectId", "variantGroupId", "articleId")
    REFERENCES "InventoryVariant" ("workspaceId", "projectId", "groupId", "articleId") ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "listId", currency)
    REFERENCES "SalesPriceList" ("workspaceId", "projectId", id, currency) DEFERRABLE INITIALLY DEFERRED
);

ALTER TABLE "SalesVariantPricePolicyRevision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesVariantPricePolicyRevision" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON "SalesVariantPricePolicyRevision" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true),'')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true),'')::uuid
);
GRANT SELECT, INSERT ON "SalesVariantPricePolicyRevision" TO orbit_app;

COMMIT;
