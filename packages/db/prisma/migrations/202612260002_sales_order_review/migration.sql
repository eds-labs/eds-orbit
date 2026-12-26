BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "SalesOrderReviewRule" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "scopeKey" text NOT NULL,
  scope jsonb NOT NULL,
  conditions jsonb NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  state text NOT NULL CHECK (state IN ('draft', 'active', 'paused', 'superseded')),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE ("projectId", "scopeKey", version),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX sales_order_review_one_active_rule
  ON "SalesOrderReviewRule" ("projectId", "scopeKey") WHERE state = 'active';
CREATE UNIQUE INDEX sales_order_review_one_draft_rule
  ON "SalesOrderReviewRule" ("projectId", "scopeKey") WHERE state = 'draft';

CREATE TABLE "SalesOrderReview" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid,
  "orderVersion" integer,
  "actorId" text NOT NULL,
  "sourceKey" text,
  "sourceRevision" text,
  "payloadHash" text,
  source jsonb NOT NULL,
  "normalizedInput" jsonb,
  "paymentEvidence" jsonb,
  submitted boolean NOT NULL DEFAULT true,
  status text NOT NULL CHECK (status IN ('draft','pending','needs_review','waiting','released','failed')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  result jsonb,
  "jobId" uuid,
  "stockItemIds" uuid[] NOT NULL DEFAULT '{}',
  "retryAt" timestamptz(3),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE ("projectId", id),
  UNIQUE ("projectId", "orderId"),
  UNIQUE ("projectId", "sourceKey"),
  CHECK (("sourceKey" IS NULL) = ("sourceRevision" IS NULL)
    AND ("sourceKey" IS NULL) = ("payloadHash" IS NULL)),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId", "orderId") REFERENCES "FinanceSaleOrder" ("projectId", id) ON DELETE SET NULL ("orderId")
);
CREATE INDEX "SalesOrderReview_projectId_status_updatedAt_id_idx"
  ON "SalesOrderReview" ("projectId", status, "updatedAt" DESC, id);
CREATE INDEX sales_order_review_due_idx
  ON "SalesOrderReview" ("projectId", "retryAt", id)
  WHERE submitted AND status IN ('pending', 'waiting');

CREATE TABLE "SalesOrderReviewDecision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "reviewId" uuid NOT NULL,
  "actorId" text NOT NULL,
  kind text NOT NULL,
  status text NOT NULL,
  details jsonb NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId", "reviewId") REFERENCES "SalesOrderReview" ("projectId", id) ON DELETE CASCADE
);
CREATE INDEX "SalesOrderReviewDecision_projectId_reviewId_createdAt_id_idx"
  ON "SalesOrderReviewDecision" ("projectId", "reviewId", "createdAt", id);

CREATE TABLE "SalesOrderReviewHold" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('customer','order')),
  "subjectId" uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  active boolean NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  "updatedBy" text NOT NULL,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY ("projectId", kind, "subjectId"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'SalesOrderReviewRule', 'SalesOrderReview', 'SalesOrderReviewDecision', 'SalesOrderReviewHold'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format($policy$
      CREATE POLICY tenant ON %I USING (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      )
    $policy$, table_name);
  END LOOP;
END $$;

GRANT SELECT, INSERT ON "SalesOrderReviewRule", "SalesOrderReview",
  "SalesOrderReviewDecision", "SalesOrderReviewHold" TO orbit_app;
GRANT UPDATE (state) ON "SalesOrderReviewRule" TO orbit_app;
GRANT UPDATE ("orderId", "orderVersion", "actorId", "sourceRevision", "payloadHash", source,
  "normalizedInput", "paymentEvidence", submitted, status, version, result,
  "jobId", "stockItemIds", "retryAt", "updatedAt") ON "SalesOrderReview" TO orbit_app;
GRANT UPDATE (version, active, reason, "updatedBy", "updatedAt") ON "SalesOrderReviewHold" TO orbit_app;

COMMIT;
