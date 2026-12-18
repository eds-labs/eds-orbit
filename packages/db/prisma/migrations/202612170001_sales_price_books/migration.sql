BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "SalesCustomerProfile"
  ADD CONSTRAINT "SalesCustomerProfile_scope_key" UNIQUE ("workspaceId", "projectId", id);

CREATE TABLE "SalesPriceList" (
  id uuid NOT NULL,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  code text NOT NULL CHECK (code COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  currency text NOT NULL CHECK (currency IN ('EUR', 'USD', 'GBP', 'CHF', 'USDC')),
  standard boolean NOT NULL,
  PRIMARY KEY ("projectId", id),
  UNIQUE ("workspaceId", "projectId", id),
  UNIQUE ("workspaceId", "projectId", id, currency),
  UNIQUE ("projectId", code),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX "sales_price_list_default_idx"
  ON "SalesPriceList" ("projectId", currency) WHERE standard;

CREATE TABLE "SalesPriceListRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "listId" uuid NOT NULL,
  version int NOT NULL CHECK (version > 0),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  "validFrom" date NOT NULL,
  "validUntil" date CHECK ("validUntil" >= "validFrom"),
  archived boolean NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[a-f0-9]{64}$'),
  "recordedBy" text NOT NULL,
  "recordedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("projectId", "listId", version),
  UNIQUE ("projectId", "requestId"),
  FOREIGN KEY ("workspaceId", "projectId", "listId")
    REFERENCES "SalesPriceList" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

CREATE TABLE "SalesPriceRule" (
  id uuid NOT NULL,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('price', 'retail', 'floor', 'discount', 'assignment')),
  scope text NOT NULL CHECK (scope IN ('list', 'customer', 'group', 'standard')),
  currency text NOT NULL CHECK (currency IN ('EUR', 'USD', 'GBP', 'CHF', 'USDC')),
  "articleId" uuid,
  "unitCode" text CHECK ("unitCode" COLLATE "C" ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  "customerId" uuid,
  "groupId" uuid,
  "listId" uuid,
  CHECK ((scope = 'customer') = ("customerId" IS NOT NULL)),
  CHECK ((scope = 'group') = ("groupId" IS NOT NULL)),
  CHECK ((scope = 'list' OR kind = 'assignment') = ("listId" IS NOT NULL)),
  CHECK (
    (kind = 'assignment' AND scope IN ('customer','group') AND "articleId" IS NULL AND "unitCode" IS NULL)
    OR (kind = 'price' AND scope IN ('list','customer','group') AND "articleId" IS NOT NULL AND "unitCode" IS NOT NULL)
    OR (kind IN ('retail','floor') AND scope = 'standard' AND "articleId" IS NOT NULL AND "unitCode" IS NOT NULL)
    OR (kind = 'discount' AND scope = 'customer' AND ("articleId" IS NOT NULL OR "unitCode" IS NULL))
  ),
  PRIMARY KEY ("projectId", id),
  UNIQUE ("workspaceId", "projectId", id),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "customerId")
    REFERENCES "SalesCustomerProfile" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "groupId")
    REFERENCES "SalesCustomerGroup" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "listId", currency)
    REFERENCES "SalesPriceList" ("workspaceId", "projectId", id, currency) DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX "sales_price_rule_article_idx"
  ON "SalesPriceRule" ("projectId", "articleId", currency, scope);
CREATE INDEX "sales_price_rule_customer_idx"
  ON "SalesPriceRule" ("projectId", "customerId", currency, kind);
CREATE INDEX "sales_price_rule_group_idx"
  ON "SalesPriceRule" ("projectId", "groupId", currency, kind);
CREATE INDEX "sales_price_rule_list_idx"
  ON "SalesPriceRule" ("projectId", "listId", "articleId", kind);

CREATE TABLE "SalesPriceRuleRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "ruleId" uuid NOT NULL,
  version int NOT NULL CHECK (version > 0),
  "validFrom" date NOT NULL,
  "validUntil" date CHECK ("validUntil" >= "validFrom"),
  archived boolean NOT NULL,
  priority int NOT NULL CHECK (priority BETWEEN -10000 AND 10000),
  "amountMicros" bigint CHECK ("amountMicros" BETWEEN 1 AND 9999999999999999),
  details jsonb NOT NULL CHECK (jsonb_typeof(details) = 'object'),
  "baseUnit" text,
  numerator text CHECK (numerator COLLATE "C" ~ '^[1-9][0-9]{0,17}$'),
  denominator text CHECK (denominator COLLATE "C" ~ '^[1-9][0-9]{0,17}$'),
  CHECK ((("baseUnit" IS NULL) = (numerator IS NULL)) AND ((numerator IS NULL) = (denominator IS NULL))),
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[a-f0-9]{64}$'),
  "recordedBy" text NOT NULL,
  "recordedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("projectId", "ruleId", version),
  UNIQUE ("projectId", "requestId"),
  FOREIGN KEY ("workspaceId", "projectId", "ruleId")
    REFERENCES "SalesPriceRule" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['SalesPriceList', 'SalesPriceListRevision', 'SalesPriceRule', 'SalesPriceRuleRevision'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY project_isolation ON %I USING ("workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid)',
      table_name
    );
  END LOOP;
END $$;

GRANT SELECT, INSERT ON "SalesPriceList", "SalesPriceListRevision", "SalesPriceRule", "SalesPriceRuleRevision" TO orbit_app;

COMMIT;
