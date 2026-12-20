BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "SalesCrossBorderEvidence" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "deliveryId" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('transport', 'export', 'vies_valid', 'vies_invalid', 'vies_unavailable', 'vat_official')),
  "fileId" uuid,
  "fileModule" text NOT NULL DEFAULT 'sales' CHECK ("fileModule" = 'sales'),
  "partnerId" uuid,
  "vatVersion" integer,
  "observedOn" date NOT NULL,
  reference text CHECK (length(reference) BETWEEN 1 AND 120),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "deliveryId")
    REFERENCES "FinanceDelivery" ("workspaceId", "projectId", id),
  FOREIGN KEY ("workspaceId", "projectId", "fileId", "fileModule")
    REFERENCES "File" ("workspaceId", "projectId", id, "moduleId"),
  CHECK ((kind IN ('transport','export','vat_official')) = ("fileId" IS NOT NULL)),
  CHECK ((kind NOT IN ('transport','export')) = ("partnerId" IS NOT NULL AND "vatVersion" IS NOT NULL))
);
CREATE INDEX sales_cross_border_evidence_delivery
  ON "SalesCrossBorderEvidence" ("workspaceId", "projectId", "deliveryId", "createdAt" DESC);
ALTER TABLE "SalesCrossBorderEvidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesCrossBorderEvidence" FORCE ROW LEVEL SECURITY;
CREATE POLICY sales_cross_border_evidence_scope ON "SalesCrossBorderEvidence"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );
GRANT SELECT, INSERT ON "SalesCrossBorderEvidence" TO orbit_app;
COMMIT;
