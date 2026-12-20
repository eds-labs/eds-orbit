BEGIN;

CREATE TABLE "SalesPickConfirmation" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL,
  "previewToken" text NOT NULL,
  "progressToken" text NOT NULL,
  payload jsonb NOT NULL,
  "confirmedBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT current_timestamp,
  CONSTRAINT sales_pick_confirmation_order_fkey
    FOREIGN KEY ("workspaceId", "projectId", "orderId")
    REFERENCES "FinanceSaleOrder" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT sales_pick_confirmation_request_key UNIQUE ("workspaceId", "projectId", "requestId"),
  CONSTRAINT sales_pick_confirmation_progress_key UNIQUE ("workspaceId", "projectId", "orderId", "progressToken")
);

ALTER TABLE "SalesPickConfirmation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesPickConfirmation" FORCE ROW LEVEL SECURITY;

CREATE POLICY sales_pick_confirmation_scope ON "SalesPickConfirmation"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

GRANT SELECT, INSERT ON "SalesPickConfirmation" TO orbit_app;

COMMIT;
