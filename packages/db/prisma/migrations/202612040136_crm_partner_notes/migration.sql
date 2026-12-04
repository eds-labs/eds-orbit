BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "CrmPartnerNote" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "partnerId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "kind" text NOT NULL,
  "body" text,
  "occurredOn" date,
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "redactedAt" timestamptz(3),
  CONSTRAINT crm_partner_note_request_key UNIQUE ("projectId", "requestId"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  FOREIGN KEY ("projectId", "partnerId") REFERENCES "FinanceCounterparty" ("projectId", "id") ON DELETE CASCADE,
  CHECK ("kind" IN ('conversation', 'customer_internal', 'supplier_internal')),
  CHECK (("kind" = 'conversation') = ("occurredOn" IS NOT NULL)),
  CHECK (("body" IS NOT NULL AND char_length(btrim("body")) BETWEEN 1 AND 4000 AND "redactedAt" IS NULL)
    OR ("body" IS NULL AND "redactedAt" IS NOT NULL))
);
CREATE INDEX crm_partner_note_page_idx ON "CrmPartnerNote" ("projectId", "partnerId", "kind", "createdAt", "id");

ALTER TABLE "CrmPartnerNote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CrmPartnerNote" FORCE ROW LEVEL SECURITY;

CREATE POLICY project_read ON "CrmPartnerNote" FOR SELECT
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);

CREATE POLICY project_append ON "CrmPartnerNote" FOR INSERT
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
     AND "redactedAt" IS NULL);

CREATE POLICY project_redact ON "CrmPartnerNote" FOR UPDATE
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
     AND "redactedAt" IS NULL)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
     AND "redactedAt" IS NOT NULL AND "body" IS NULL);

GRANT SELECT, INSERT ON "CrmPartnerNote" TO orbit_app;
GRANT UPDATE ("body", "redactedAt") ON "CrmPartnerNote" TO orbit_app;
COMMIT;
