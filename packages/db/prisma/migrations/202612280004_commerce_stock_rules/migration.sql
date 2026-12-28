BEGIN;

CREATE TABLE "CommerceStockRule" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "channelId" uuid NOT NULL,
  "articleId" uuid,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  policy jsonb NOT NULL CHECK (jsonb_typeof(policy) = 'object'),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("workspaceId", "projectId", "channelId")
    REFERENCES "CommerceChannel" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX commerce_stock_rule_identity_key
  ON "CommerceStockRule" ("workspaceId", "projectId", "channelId", "articleId") NULLS NOT DISTINCT;
ALTER TABLE "CommerceStockRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CommerceStockRule" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "CommerceStockRule" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
) WITH CHECK (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);
GRANT SELECT, INSERT ON "CommerceStockRule" TO orbit_app;
GRANT UPDATE (policy, revision, "updatedAt") ON "CommerceStockRule" TO orbit_app;

COMMIT;
