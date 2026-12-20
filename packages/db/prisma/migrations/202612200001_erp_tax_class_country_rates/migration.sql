BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "ErpTaxClass"
  ADD COLUMN "managedKind" text CHECK ("managedKind" IN ('standard', 'reduced')),
  ADD CONSTRAINT "erp_tax_class_managed_kind_key" UNIQUE ("workspaceId", "projectId", "managedKind");

-- A rate starts on effectiveFrom and ends when the next version starts.
-- Unique starts give each project, class and country a non-overlapping history.
CREATE TABLE "ErpTaxClassRate" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "taxClassId" uuid NOT NULL,
  "countryCode" text NOT NULL CHECK ("countryCode" COLLATE "C" ~ '^[A-Z]{2}$'),
  "basisPoints" integer NOT NULL CHECK ("basisPoints" BETWEEN 0 AND 10000),
  "effectiveFrom" date NOT NULL,
  "sourceUrl" text CHECK ("sourceUrl" LIKE 'https://%'),
  "sourceCheckedOn" date,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "erp_tax_class_rate_start_key" UNIQUE (
    "workspaceId", "projectId", "taxClassId", "countryCode", "effectiveFrom"
  ),
  CONSTRAINT "erp_tax_class_rate_class_fkey" FOREIGN KEY ("workspaceId", "projectId", "taxClassId")
    REFERENCES "ErpTaxClass" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

ALTER TABLE "ErpTaxClassRate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ErpTaxClassRate" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "ErpTaxClassRate"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);

COMMIT;
