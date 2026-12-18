BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "SalesPricingDraft" (
  id uuid NOT NULL,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  kind text NOT NULL,
  code text CHECK (code COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  "listId" uuid,
  "customerId" uuid,
  "articleId" uuid,
  "customerGroupId" uuid,
  "articleGroupId" uuid,
  currency text CHECK (currency IN ('EUR', 'USD', 'GBP', 'CHF', 'USDC')),
  "unitCode" text CHECK ("unitCode" COLLATE "C" ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  "customerGroupKind" text GENERATED ALWAYS AS ('customerDiscountGroup'::text) STORED,
  "articleGroupKind" text GENERATED ALWAYS AS ('articleDiscountGroup'::text) STORED,
  CHECK (kind IN (
    'derivation', 'customerDiscountGroup', 'articleDiscountGroup',
    'customerDiscountMembership', 'articleDiscountMembership', 'matrix'
  )),
  CHECK ((kind IN ('customerDiscountGroup', 'articleDiscountGroup')) = (code IS NOT NULL)),
  CHECK ((kind = 'derivation') = ("listId" IS NOT NULL)),
  CHECK ((kind = 'customerDiscountMembership') = ("customerId" IS NOT NULL)),
  CHECK ((kind = 'articleDiscountMembership') = ("articleId" IS NOT NULL)),
  CHECK ((kind = 'matrix') = ("customerGroupId" IS NOT NULL)),
  CHECK ((kind = 'matrix') = ("articleGroupId" IS NOT NULL)),
  CHECK ((kind = 'matrix') = (currency IS NOT NULL)),
  CHECK ((kind = 'matrix') = ("unitCode" IS NOT NULL)),
  PRIMARY KEY ("projectId", id),
  UNIQUE ("workspaceId", "projectId", id, kind),
  UNIQUE ("projectId", kind, code),
  UNIQUE ("projectId", "customerId"),
  UNIQUE ("projectId", "articleId"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "listId")
    REFERENCES "SalesPriceList" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "customerId")
    REFERENCES "SalesCustomerProfile" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "customerGroupId", "customerGroupKind")
    REFERENCES "SalesPricingDraft" ("workspaceId", "projectId", id, kind) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "articleGroupId", "articleGroupKind")
    REFERENCES "SalesPricingDraft" ("workspaceId", "projectId", id, kind) DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX "sales_pricing_draft_kind_idx"
  ON "SalesPricingDraft" ("projectId", kind, id);
CREATE INDEX "sales_pricing_draft_list_idx"
  ON "SalesPricingDraft" ("projectId", "listId");
CREATE INDEX "sales_pricing_draft_matrix_idx"
  ON "SalesPricingDraft" ("projectId", "customerGroupId", "articleGroupId", currency, "unitCode");
CREATE INDEX "sales_pricing_draft_article_group_idx"
  ON "SalesPricingDraft" ("projectId", "articleGroupId");

CREATE TABLE "SalesPricingDraftRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  kind text NOT NULL,
  "draftId" uuid NOT NULL,
  version int NOT NULL CHECK (version > 0),
  archived boolean NOT NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  value jsonb NOT NULL CHECK (jsonb_typeof(value) = 'object' AND value ->> 'kind' IS NOT DISTINCT FROM kind),
  "referenceListId" uuid,
  "groupId" uuid,
  "groupKind" text GENERATED ALWAYS AS (
    CASE kind WHEN 'customerDiscountMembership' THEN 'customerDiscountGroup'::text
      WHEN 'articleDiscountMembership' THEN 'articleDiscountGroup'::text END
  ) STORED,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[a-f0-9]{64}$'),
  "recordedBy" text NOT NULL,
  "recordedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ((kind = 'derivation') = ("referenceListId" IS NOT NULL)),
  CHECK ((kind IN ('customerDiscountMembership','articleDiscountMembership')) = ("groupId" IS NOT NULL)),
  CHECK ("referenceListId" IS NOT DISTINCT FROM (value ->> 'referenceListId')::uuid),
  CHECK ("groupId" IS NOT DISTINCT FROM (value ->> 'groupId')::uuid),
  UNIQUE ("projectId", "draftId", version),
  UNIQUE ("projectId", "requestId"),
  FOREIGN KEY ("workspaceId", "projectId", "draftId", kind)
    REFERENCES "SalesPricingDraft" ("workspaceId", "projectId", id, kind) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "referenceListId")
    REFERENCES "SalesPriceList" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "groupId", "groupKind")
    REFERENCES "SalesPricingDraft" ("workspaceId", "projectId", id, kind) DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX "sales_pricing_draft_reference_idx"
  ON "SalesPricingDraftRevision" ("projectId", "referenceListId");
CREATE INDEX "sales_pricing_draft_membership_group_idx"
  ON "SalesPricingDraftRevision" ("projectId", "groupId");

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['SalesPricingDraft', 'SalesPricingDraftRevision'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY project_isolation ON %I USING ("workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid)',
      table_name
    );
  END LOOP;
END $$;

GRANT SELECT, INSERT ON "SalesPricingDraft", "SalesPricingDraftRevision" TO orbit_app;

COMMIT;
