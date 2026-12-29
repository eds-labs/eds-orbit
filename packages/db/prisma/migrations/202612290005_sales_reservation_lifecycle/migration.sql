BEGIN;

ALTER TABLE "FinanceSaleLine" ADD COLUMN "reservationRevision" integer NOT NULL DEFAULT 0;

CREATE FUNCTION sales_reservation_revision() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.reserved, NEW."itemId", NEW."unitSnapshot", NEW."setSnapshot") IS DISTINCT FROM
     (OLD.reserved, OLD."itemId", OLD."unitSnapshot", OLD."setSnapshot") THEN
    NEW."reservationRevision" := OLD."reservationRevision" + 1;
  ELSE
    NEW."reservationRevision" := OLD."reservationRevision";
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sales_reservation_revision_update
  BEFORE UPDATE ON "FinanceSaleLine" FOR EACH ROW EXECUTE FUNCTION sales_reservation_revision();

CREATE TABLE "SalesReservationPolicy" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "ruleId" uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  priority integer NOT NULL CHECK (priority BETWEEN 1 AND 1000000),
  definition jsonb NOT NULL,
  "active" boolean NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" text NOT NULL,
  UNIQUE ("workspaceId", "projectId", id),
  UNIQUE ("workspaceId", "projectId", "ruleId", revision)
);
CREATE UNIQUE INDEX sales_reservation_policy_active
  ON "SalesReservationPolicy" ("workspaceId", "projectId", "ruleId") WHERE active;
CREATE UNIQUE INDEX sales_reservation_policy_priority
  ON "SalesReservationPolicy" ("workspaceId", "projectId", priority) WHERE active;

CREATE TABLE "SalesReservationBinding" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "lineId" uuid NOT NULL,
  "policyId" uuid,
  "reservedAt" timestamptz(3) NOT NULL,
  "expiresAt" timestamptz(3),
  "nextCheckAt" timestamptz(3),
  "noticeLeadHours" integer,
  "noticeSentAt" timestamptz(3),
  "remaining" numeric(16,6) NOT NULL CHECK ("remaining" >= 0),
  "expiredQuantity" numeric(16,6) NOT NULL DEFAULT 0 CHECK ("expiredQuantity" >= 0),
  "reallocationPending" numeric(16,6) NOT NULL DEFAULT 0 CHECK ("reallocationPending" >= 0 AND "reallocationPending" <= "expiredQuantity"),
  "releaseSignalId" uuid,
  "movementIds" uuid[] NOT NULL,
  "nativeRevision" integer NOT NULL CHECK ("nativeRevision" >= 0),
  "version" integer NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "status" text NOT NULL CHECK ("status" IN ('active', 'spent', 'expired', 'clarification')),
  "reason" text,
  "closedAt" timestamptz(3),
  UNIQUE ("workspaceId", "projectId", id),
  FOREIGN KEY ("workspaceId", "projectId", "orderId", "lineId")
    REFERENCES "FinanceSaleLine" ("workspaceId", "projectId", "orderId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "policyId")
    REFERENCES "SalesReservationPolicy" ("workspaceId", "projectId", id)
);
CREATE INDEX sales_reservation_binding_line
  ON "SalesReservationBinding" ("workspaceId", "projectId", "orderId", "lineId", "reservedAt", id);
CREATE INDEX sales_reservation_binding_due
  ON "SalesReservationBinding" ("workspaceId", "projectId", "nextCheckAt", id)
  WHERE status = 'active' AND "nextCheckAt" IS NOT NULL;
CREATE INDEX sales_reservation_binding_pending
  ON "SalesReservationBinding" ("workspaceId", "projectId", "lineId")
  WHERE "reallocationPending" > 0 AND "releaseSignalId" IS NULL;

CREATE TABLE "SalesReservationAction" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "bindingId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL,
  result jsonb NOT NULL,
  UNIQUE ("workspaceId", "projectId", "requestId"),
  FOREIGN KEY ("workspaceId", "projectId", "bindingId")
    REFERENCES "SalesReservationBinding" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['SalesReservationPolicy', 'SalesReservationBinding', 'SalesReservationAction'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', target);
    EXECUTE format($policy$
      CREATE POLICY project_scope ON %I USING (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      ) WITH CHECK (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      )
    $policy$, target);
  END LOOP;
END $$;
REVOKE ALL ON "SalesReservationPolicy", "SalesReservationBinding", "SalesReservationAction" FROM orbit_app, orbit_auth;
GRANT SELECT, INSERT ON "SalesReservationPolicy", "SalesReservationBinding", "SalesReservationAction" TO orbit_app;
GRANT UPDATE (active) ON "SalesReservationPolicy" TO orbit_app;
GRANT UPDATE ("expiresAt", "nextCheckAt", "noticeSentAt", remaining, "expiredQuantity", "reallocationPending",
  "releaseSignalId", "nativeRevision", version, status, reason, "closedAt") ON "SalesReservationBinding" TO orbit_app;

COMMIT;
