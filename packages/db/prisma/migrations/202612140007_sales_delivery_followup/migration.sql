BEGIN;

CREATE TABLE "SalesDeliveryFollowup" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "orderVersion" integer NOT NULL CHECK ("orderVersion" > 0),
  "ruleVersion" integer NOT NULL CHECK ("ruleVersion" > 0),
  "eventId" uuid NOT NULL,
  "actorId" text NOT NULL,
  "jobId" uuid,
  attempt integer NOT NULL DEFAULT 1 CHECK (attempt > 0),
  status text NOT NULL CHECK (status IN ('queued', 'prepared', 'retryable', 'blocked', 'stale')),
  "errorCode" text,
  draft jsonb,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT sales_followup_order_key UNIQUE ("workspaceId", "projectId", "orderId"),
  CONSTRAINT sales_followup_event_key UNIQUE ("workspaceId", "projectId", "eventId"),
  CONSTRAINT sales_followup_order_fk FOREIGN KEY ("workspaceId", "projectId", "orderId")
    REFERENCES "FinanceSaleOrder" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT sales_followup_draft_check CHECK (
    (status = 'prepared' AND draft IS NOT NULL AND jsonb_typeof(draft) = 'object') OR
    (status <> 'prepared' AND draft IS NULL)
  )
);

ALTER TABLE "SalesDeliveryFollowup" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesDeliveryFollowup" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "SalesDeliveryFollowup" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);

GRANT SELECT, INSERT ON "SalesDeliveryFollowup" TO orbit_app;
GRANT UPDATE ("jobId", attempt, status, "errorCode", draft, "updatedAt") ON "SalesDeliveryFollowup" TO orbit_app;

COMMIT;
