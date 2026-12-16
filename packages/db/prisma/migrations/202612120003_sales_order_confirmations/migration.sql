BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceSaleOrder"
  ADD COLUMN "releasedAt" timestamptz(3),
  ADD COLUMN "releasedBy" text,
  ADD COLUMN "releaseVersion" integer,
  ADD COLUMN "releaseSnapshot" jsonb,
  ADD COLUMN "releaseCompanyId" uuid,
  ADD CONSTRAINT finance_sale_order_release_company_fk
    FOREIGN KEY ("projectId", "releaseCompanyId") REFERENCES "CrmCompany" ("projectId", id),
  DROP CONSTRAINT "finance_sale_order_draft_shape_check";

-- Apply the new shape only to explicit releases. Historic offer-derived
-- orders retain their UUID, offer source, status, references and timestamps.
ALTER TABLE "FinanceSaleOrder"
  ADD CONSTRAINT finance_sale_order_draft_shape_check CHECK (
    (
      "releaseVersion" IS NULL AND "releasedAt" IS NULL AND "releasedBy" IS NULL
      AND "releaseSnapshot" IS NULL AND "releaseCompanyId" IS NULL
      AND (
        (
          status = 'draft' AND "offerId" IS NULL AND NOT "directFulfillment"
          AND "draftPartnerId" IS NOT NULL AND "draftRequestId" IS NOT NULL
          AND "draftRequestHash" IS NOT NULL
          AND "draftRequestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'
          AND "draftSnapshot" IS NOT NULL AND jsonb_typeof("draftSnapshot") = 'object'
        )
        OR (
          status <> 'draft' AND "offerId" IS NOT NULL
          AND "draftPartnerId" IS NULL AND "draftRequestId" IS NULL
          AND "draftRequestHash" IS NULL AND "draftSnapshot" IS NULL
        )
      )
    )
    OR (
      status IN ('open', 'closed') AND "offerId" IS NULL
      AND "draftPartnerId" IS NULL AND "draftSnapshot" IS NULL
      AND "draftRequestId" IS NOT NULL AND "draftRequestHash" IS NOT NULL
      AND "draftRequestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'
      AND "releasedAt" IS NOT NULL AND "releasedBy" IS NOT NULL
      AND "releaseVersion" IS NOT NULL AND "releaseVersion" BETWEEN 2 AND version
      AND "releaseSnapshot" IS NOT NULL AND jsonb_typeof("releaseSnapshot") = 'object'
      AND "releaseCompanyId" IS NOT NULL
    )
  );

CREATE FUNCTION finance_sale_order_release_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD."releaseVersion" IS NOT NULL AND
    ROW(OLD."releasedAt", OLD."releasedBy", OLD."releaseVersion", OLD."releaseSnapshot",
        OLD."releaseCompanyId", OLD."externalKey", OLD."draftRequestId", OLD."draftRequestHash")
    IS DISTINCT FROM
    ROW(NEW."releasedAt", NEW."releasedBy", NEW."releaseVersion", NEW."releaseSnapshot",
        NEW."releaseCompanyId", NEW."externalKey", NEW."draftRequestId", NEW."draftRequestHash")
  THEN
    RAISE EXCEPTION 'SALE_ORDER_RELEASE_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_sale_order_release_immutable
BEFORE UPDATE ON "FinanceSaleOrder"
FOR EACH ROW EXECUTE FUNCTION finance_sale_order_release_immutable();

ALTER TABLE "FinanceSaleLine" ADD COLUMN "sourceDraftLineId" uuid;

CREATE FUNCTION finance_sale_order_draft_line_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW."sourceDraftLineId" IS DISTINCT FROM OLD."sourceDraftLineId" THEN
    RAISE EXCEPTION 'SALE_SOURCE_DRAFT_LINE_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_sale_order_draft_line_immutable
BEFORE UPDATE OF "sourceDraftLineId" ON "FinanceSaleLine"
FOR EACH ROW EXECUTE FUNCTION finance_sale_order_draft_line_immutable();

CREATE TABLE "SalesOrderConfirmation" (
  id uuid NOT NULL PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "orderId" uuid NOT NULL,
  "orderRevision" integer NOT NULL CHECK ("orderRevision" > 0),
  "issuedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "issuedBy" text NOT NULL,
  "issuerReleaseId" uuid NOT NULL,
  number text NOT NULL,
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  pdf bytea NOT NULL CHECK (octet_length(pdf) > 0),
  sha256 text NOT NULL CHECK (sha256 COLLATE "C" ~ '^[0-9a-f]{64}$'),
  UNIQUE ("projectId", id),
  UNIQUE ("projectId", "orderId", "orderRevision"),
  UNIQUE ("projectId", number),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId", "orderId") REFERENCES "FinanceSaleOrder" ("projectId", id),
  FOREIGN KEY ("projectId", "issuerReleaseId") REFERENCES "FinanceIssuerRelease" ("projectId", id)
);

ALTER TABLE "SalesOrderConfirmation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesOrderConfirmation" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "SalesOrderConfirmation"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

COMMIT;
