BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "CrmPartnerTaxIdentifiers" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "partnerId" uuid NOT NULL,
  "vatCountryCode" text,
  "vatNumber" text,
  "nationalCountryCode" text,
  "nationalTaxNumber" text,
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY ("projectId", "partnerId"),
  FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId", "partnerId")
    REFERENCES "FinanceCounterparty" ("projectId", id) ON DELETE CASCADE,
  CHECK (("vatCountryCode" IS NULL) = ("vatNumber" IS NULL)),
  CHECK (("nationalCountryCode" IS NULL) = ("nationalTaxNumber" IS NULL)),
  CHECK ("vatCountryCode" COLLATE "C" ~ '^[A-Z]{2}$'),
  CHECK ("nationalCountryCode" COLLATE "C" ~ '^[A-Z]{2}$'),
  CHECK ("vatNumber" COLLATE "C" ~ '^[A-Z0-9][A-Z0-9 ./-]{1,39}$'),
  CHECK ("nationalTaxNumber" COLLATE "C" ~ '^[A-Z0-9][A-Z0-9 ./-]{1,39}$')
);

ALTER TABLE "CrmPartnerTaxIdentifiers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CrmPartnerTaxIdentifiers" FORCE ROW LEVEL SECURITY;

CREATE POLICY project_isolation ON "CrmPartnerTaxIdentifiers" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);

GRANT SELECT, INSERT ON "CrmPartnerTaxIdentifiers" TO orbit_app;
GRANT UPDATE ("vatCountryCode", "vatNumber", "nationalCountryCode", "nationalTaxNumber", version)
  ON "CrmPartnerTaxIdentifiers" TO orbit_app;

COMMIT;
