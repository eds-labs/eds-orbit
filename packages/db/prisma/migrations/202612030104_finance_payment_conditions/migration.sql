BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "FinancePaymentCondition" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('method', 'term')),
  "code" text NOT NULL CHECK ("code" COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  "name" text NOT NULL CHECK (length(btrim("name")) BETWEEN 1 AND 160),
  "validFrom" date,
  "validUntil" date,
  "dueDays" int,
  "discountDays" int,
  "discountBasisPoints" int,
  "version" int NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "archivedAt" timestamptz(3),
  UNIQUE ("workspaceId", "projectId", "id"),
  UNIQUE ("projectId", "kind", "code"),
  CONSTRAINT "FinancePaymentCondition_project_fkey" FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  CONSTRAINT "FinancePaymentCondition_dates" CHECK ("validFrom" <= "validUntil"),
  CONSTRAINT "FinancePaymentCondition_terms" CHECK (
    ("kind" = 'method' AND "dueDays" IS NULL AND "discountDays" IS NULL AND "discountBasisPoints" IS NULL)
    OR (
      "kind" = 'term' AND "dueDays" IS NOT NULL AND "dueDays" BETWEEN 0 AND 365
      AND (
        ("discountDays" IS NULL AND "discountBasisPoints" IS NULL)
        OR ("discountDays" IS NOT NULL AND "discountBasisPoints" IS NOT NULL
          AND "discountDays" BETWEEN 0 AND "dueDays" AND "discountBasisPoints" BETWEEN 1 AND 10000)
      )
    )
  )
);

ALTER TABLE "FinancePaymentCondition" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinancePaymentCondition" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "FinancePaymentCondition"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);

GRANT SELECT, INSERT ON "FinancePaymentCondition" TO orbit_app;
GRANT UPDATE ("name", "validFrom", "validUntil", "dueDays", "discountDays", "discountBasisPoints", "version", "updatedAt", "archivedAt")
  ON "FinancePaymentCondition" TO orbit_app;

COMMIT;
