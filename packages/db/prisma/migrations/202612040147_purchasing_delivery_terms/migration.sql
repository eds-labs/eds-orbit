BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "PurchasingDeliveryTerm" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "code" text NOT NULL CHECK ("code" COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  "name" text NOT NULL CHECK (length(btrim("name")) BETWEEN 1 AND 160),
  "terms" text NOT NULL CHECK (length(btrim("terms")) BETWEEN 1 AND 2000),
  "version" int NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "active" boolean NOT NULL DEFAULT true,
  UNIQUE ("workspaceId", "projectId", "id"),
  UNIQUE ("projectId", "code"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE
);

ALTER TABLE "PurchasingDeliveryTerm" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PurchasingDeliveryTerm" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "PurchasingDeliveryTerm"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
     AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);

ALTER TABLE "PurchasingSupplier"
  ADD COLUMN "defaultDeliveryTermId" uuid,
  ADD CONSTRAINT "purchasing_supplier_delivery_term_fk"
    FOREIGN KEY ("workspaceId", "projectId", "defaultDeliveryTermId")
    REFERENCES "PurchasingDeliveryTerm" ("workspaceId", "projectId", "id")
    DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE "PurchasingOrderDraft"
  ADD COLUMN "deliveryTermSnapshot" jsonb;

COMMIT;
