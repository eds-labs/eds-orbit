BEGIN;
SET LOCAL lock_timeout = '10s';

-- Historic delivery rows resolve from the immutable original order source.
-- New deliveries capture the commercial revision at the point of booking.
ALTER TABLE "FinanceDelivery"
  ADD COLUMN "orderRevision" integer CHECK ("orderRevision" > 0);

CREATE TABLE "SalesOrderRevision" (
  id uuid NOT NULL PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 1),
  "expectedVersion" integer NOT NULL CHECK ("expectedVersion" > 0),
  kind text NOT NULL CHECK (kind IN ('amendment', 'cancellation')),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  "externalKey" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  changes jsonb NOT NULL CHECK (jsonb_typeof(changes) = 'object'),
  document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object'),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" text NOT NULL,
  UNIQUE ("projectId", id),
  UNIQUE ("projectId", "orderId", revision),
  UNIQUE ("projectId", "externalKey"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId", "orderId") REFERENCES "FinanceSaleOrder" ("projectId", id)
);

ALTER TABLE "SalesOrderRevision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesOrderRevision" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "SalesOrderRevision"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

COMMIT;
