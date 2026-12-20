BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "LogisticsShippingZone" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  code text NOT NULL CHECK (code COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  countries text[] NOT NULL CHECK (
    cardinality(countries) BETWEEN 1 AND 249 AND array_position(countries, NULL) IS NULL
    AND array_to_string(countries, ',') COLLATE "C" ~ '^[A-Z]{2}(,[A-Z]{2})*$'
  ),
  active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  CONSTRAINT logistics_shipping_zone_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT logistics_shipping_zone_code_key UNIQUE ("workspaceId", "projectId", code),
  CONSTRAINT logistics_shipping_zone_project_fk FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

CREATE TABLE "LogisticsShippingRule" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  code text NOT NULL CHECK (code COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  CONSTRAINT logistics_shipping_rule_scope_code_key UNIQUE ("workspaceId", "projectId", id, code),
  CONSTRAINT logistics_shipping_rule_code_key UNIQUE ("workspaceId", "projectId", code),
  CONSTRAINT logistics_shipping_rule_project_fk FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

CREATE TABLE "LogisticsShippingRuleRevision" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "ruleId" uuid NOT NULL,
  code text NOT NULL,
  version int NOT NULL CHECK (version > 0),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  "methodId" uuid NOT NULL,
  "zoneId" uuid,
  priority int NOT NULL,
  "validFrom" timestamptz(3) NOT NULL,
  "validUntil" timestamptz(3),
  enabled boolean NOT NULL DEFAULT true,
  conditions jsonb NOT NULL CHECK (jsonb_typeof(conditions) = 'object'),
  effect jsonb NOT NULL CHECK (jsonb_typeof(effect) = 'object'),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" text NOT NULL,
  CHECK ("validUntil" IS NULL OR "validFrom" < "validUntil"),
  CONSTRAINT logistics_shipping_rule_revision_version_key UNIQUE ("workspaceId", "projectId", "ruleId", version),
  CONSTRAINT logistics_shipping_rule_revision_rule_fk FOREIGN KEY ("workspaceId", "projectId", "ruleId", code)
    REFERENCES "LogisticsShippingRule" ("workspaceId", "projectId", id, code) ON DELETE CASCADE,
  CONSTRAINT logistics_shipping_rule_revision_method_fk FOREIGN KEY ("workspaceId", "projectId", "methodId")
    REFERENCES "LogisticsShippingMethod" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT logistics_shipping_rule_revision_zone_fk FOREIGN KEY ("workspaceId", "projectId", "zoneId")
    REFERENCES "LogisticsShippingZone" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX logistics_shipping_rule_revision_method_idx
  ON "LogisticsShippingRuleRevision" ("workspaceId", "projectId", "methodId");

CREATE UNIQUE INDEX logistics_shipment_method_exact_key
  ON "LogisticsShipmentMethod" ("workspaceId", "projectId", "shipmentId", "methodId");

CREATE TABLE "LogisticsShipmentTariff" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "shipmentId" uuid NOT NULL,
  "methodId" uuid NOT NULL,
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  "recordedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "recordedBy" text NOT NULL,
  CONSTRAINT logistics_shipment_tariff_shipment_key UNIQUE ("workspaceId", "projectId", "shipmentId"),
  CONSTRAINT logistics_shipment_tariff_method_fk FOREIGN KEY ("workspaceId", "projectId", "shipmentId", "methodId")
    REFERENCES "LogisticsShipmentMethod" ("workspaceId", "projectId", "shipmentId", "methodId") ON DELETE CASCADE
);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'LogisticsShippingZone', 'LogisticsShippingRule', 'LogisticsShippingRuleRevision', 'LogisticsShipmentTariff'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY ap04_shipping_tariff_scope ON %I USING (
        "workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid
        AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid
      )', table_name
    );
  END LOOP;
END $$;

GRANT SELECT, INSERT ON "LogisticsShippingZone", "LogisticsShippingRule", "LogisticsShippingRuleRevision",
  "LogisticsShipmentTariff" TO orbit_app;
GRANT UPDATE (name, countries, active, version) ON "LogisticsShippingZone" TO orbit_app;

COMMIT;
