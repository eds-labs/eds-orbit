BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "PurchasingSourcePrice" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "sourceId" uuid NOT NULL,
  "sourceVersion" int NOT NULL CHECK ("sourceVersion" > 1),
  "currency" text NOT NULL CHECK ("currency" COLLATE "C" ~ '^[A-Z]{3,4}$'),
  "netMicros" bigint NOT NULL CHECK ("netMicros" >= 0),
  "unitCode" text NOT NULL CHECK ("unitCode" COLLATE "C" ~ '^[a-z][a-z0-9-]{0,31}$'),
  "baseUnitCode" text NOT NULL CHECK ("baseUnitCode" COLLATE "C" ~ '^[a-z][a-z0-9-]{0,31}$'),
  "numerator" text NOT NULL CHECK ("numerator" COLLATE "C" ~ '^[1-9][0-9]{0,17}$'),
  "denominator" text NOT NULL CHECK ("denominator" COLLATE "C" ~ '^[1-9][0-9]{0,17}$'),
  "validFrom" date NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT purchasing_price_source_version_key UNIQUE ("projectId", "sourceId", "sourceVersion"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "sourceId") REFERENCES "PurchasingSupplierSource" ("workspaceId", "projectId", "id")
);
CREATE INDEX purchasing_price_effective_idx
  ON "PurchasingSourcePrice" ("projectId", "sourceId", "currency", "unitCode", "validFrom", "sourceVersion");
ALTER TABLE "PurchasingSourcePrice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PurchasingSourcePrice" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "PurchasingSourcePrice"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);
COMMIT;
