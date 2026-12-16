BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "FinanceDeliveryBatch" (
  id uuid NOT NULL,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "actorId" text NOT NULL,
  entries jsonb NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY ("projectId", "actorId", id),
  FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CHECK (
    CASE WHEN jsonb_typeof(entries) = 'array'
      THEN jsonb_array_length(entries) BETWEEN 2 AND 25
      ELSE false
    END
  )
);

CREATE INDEX finance_delivery_batch_recent_idx
  ON "FinanceDeliveryBatch" ("projectId", "actorId", "updatedAt" DESC, id);

ALTER TABLE "FinanceDeliveryBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceDeliveryBatch" FORCE ROW LEVEL SECURITY;

CREATE POLICY delivery_batch_actor_scope ON "FinanceDeliveryBatch"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
    AND "actorId" = nullif(current_setting('app.user_id', true), '')
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
    AND "actorId" = nullif(current_setting('app.user_id', true), '')
  );

GRANT SELECT, INSERT ON "FinanceDeliveryBatch" TO orbit_app;
GRANT UPDATE (entries, "updatedAt") ON "FinanceDeliveryBatch" TO orbit_app;

COMMIT;
