BEGIN;

CREATE TABLE "SalesDiscountApprovalRule" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  "thresholdBasisPoints" integer CHECK ("thresholdBasisPoints" BETWEEN 0 AND 10000),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT sales_discount_rule_project_version_key UNIQUE ("workspaceId", "projectId", version),
  CONSTRAINT sales_discount_rule_project_fk FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

ALTER TABLE "SalesDiscountApprovalRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesDiscountApprovalRule" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "SalesDiscountApprovalRule" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);

GRANT SELECT, INSERT ON "SalesDiscountApprovalRule" TO orbit_app;

COMMIT;
