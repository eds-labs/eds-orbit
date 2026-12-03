BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSourcePrice"
  ADD CONSTRAINT purchasing_source_price_reference_key
    UNIQUE ("workspaceId", "projectId", "sourceId", id);

CREATE TABLE "PurchasingPriceListEdition" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "supplierId" uuid NOT NULL,
  code text NOT NULL CHECK (code COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  revision integer NOT NULL CHECK (revision > 0),
  currency text NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3,4}$'),
  "validFrom" date NOT NULL,
  "validUntil" date CHECK ("validUntil" >= "validFrom"),
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT purchasing_price_list_edition_scope_key UNIQUE ("workspaceId", "projectId", "supplierId", id),
  CONSTRAINT purchasing_price_list_revision_key UNIQUE ("projectId", "supplierId", code, revision),
  CONSTRAINT purchasing_price_list_request_key UNIQUE ("projectId", "requestId"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "supplierId")
    REFERENCES "PurchasingSupplier" ("workspaceId", "projectId", id)
);

CREATE INDEX purchasing_price_list_directory_idx
  ON "PurchasingPriceListEdition" ("projectId", "supplierId", "createdAt", id);

CREATE TABLE "PurchasingPriceListEntry" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "supplierId" uuid NOT NULL,
  "editionId" uuid NOT NULL,
  "sourceId" uuid NOT NULL,
  "priceId" uuid NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 50),
  CONSTRAINT purchasing_price_list_entry_pk PRIMARY KEY ("editionId", position),
  CONSTRAINT purchasing_price_list_entry_source_key UNIQUE ("editionId", "sourceId"),
  CONSTRAINT purchasing_price_list_price_key UNIQUE ("priceId"),
  FOREIGN KEY ("workspaceId", "projectId", "supplierId", "editionId")
    REFERENCES "PurchasingPriceListEdition" ("workspaceId", "projectId", "supplierId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "supplierId", "sourceId")
    REFERENCES "PurchasingSupplierSource" ("workspaceId", "projectId", "supplierId", id),
  FOREIGN KEY ("workspaceId", "projectId", "sourceId", "priceId")
    REFERENCES "PurchasingSourcePrice" ("workspaceId", "projectId", "sourceId", id)
);

DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['PurchasingPriceListEdition', 'PurchasingPriceListEntry'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', relation_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', relation_name);
    EXECUTE format('CREATE POLICY project_scope ON %I USING (
      "workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid
      AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid
    ) WITH CHECK (
      "workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid
      AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid
    )', relation_name);
  END LOOP;
END $$;

GRANT SELECT, INSERT ON "PurchasingPriceListEdition", "PurchasingPriceListEntry" TO orbit_app;

COMMIT;
