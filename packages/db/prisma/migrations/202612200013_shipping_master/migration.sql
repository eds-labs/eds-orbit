BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceShipment"
  DROP CONSTRAINT "FinanceShipment_bookingState_check",
  ADD CONSTRAINT "FinanceShipment_bookingState_check" CHECK ("bookingState" IN (
    'pending', 'booking', 'uncertain', 'booked', 'supplier_dispatched',
    'managed_pending', 'managed_dispatched', 'pickup_pending', 'pickup_completed'
  )),
  ADD CONSTRAINT "FinanceShipment_manual_dispatch_check"
    CHECK ("bookingState" NOT IN ('managed_pending', 'managed_dispatched', 'pickup_pending', 'pickup_completed') OR (
      "originShipmentId" IS NULL AND "bookingId" IS NULL AND "leaseToken" IS NULL AND "leaseUntil" IS NULL
      AND "costMinor" IS NULL AND currency IS NULL
      AND CASE WHEN "bookingState" IN ('pickup_pending', 'pickup_completed') THEN
        carrier = '' AND "trackingNumber" IS NULL AND "labelFileId" IS NULL
      ELSE length(btrim(carrier)) > 0
      END
    ));

CREATE UNIQUE INDEX logistics_connection_scope_key ON "Connection" ("workspaceId", "projectId", id);

CREATE TABLE "LogisticsCarrier" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "code" text NOT NULL CHECK (code COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  "name" text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  "active" boolean NOT NULL DEFAULT true,
  "version" int NOT NULL DEFAULT 1 CHECK (version > 0),
  "logoFileId" uuid,
  "logoModuleId" text NOT NULL DEFAULT 'logistics' CHECK ("logoModuleId" = 'logistics'),
  "trackingUrlTemplate" text CHECK (length("trackingUrlTemplate") BETWEEN 12 AND 1000 AND "trackingUrlTemplate" LIKE 'https://%'),
  CONSTRAINT logistics_carrier_scope_key UNIQUE ("workspaceId", "projectId", "id"),
  CONSTRAINT logistics_carrier_code_key UNIQUE ("workspaceId", "projectId", "code"),
  CONSTRAINT logistics_carrier_project_fk FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CONSTRAINT logistics_carrier_logo_fk FOREIGN KEY ("workspaceId", "projectId", "logoFileId", "logoModuleId")
    REFERENCES "File" ("workspaceId", "projectId", "id", "moduleId") DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE "LogisticsSenderProfile" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "code" text NOT NULL CHECK (code COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  "name" text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  "active" boolean NOT NULL DEFAULT true,
  "version" int NOT NULL DEFAULT 1 CHECK (version > 0),
  "address" jsonb NOT NULL CHECK (jsonb_typeof(address) = 'object'),
  CONSTRAINT logistics_sender_profile_scope_key UNIQUE ("workspaceId", "projectId", "id"),
  CONSTRAINT logistics_sender_profile_code_key UNIQUE ("workspaceId", "projectId", "code"),
  CONSTRAINT logistics_sender_profile_project_fk FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);

CREATE TABLE "LogisticsCarrierAccount" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "code" text NOT NULL CHECK (code COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  "name" text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  "active" boolean NOT NULL DEFAULT true,
  "version" int NOT NULL DEFAULT 1 CHECK (version > 0),
  "carrierId" uuid NOT NULL,
  "customerNumber" text CHECK (length(btrim("customerNumber")) BETWEEN 1 AND 120),
  "contractReference" text CHECK (length(btrim("contractReference")) BETWEEN 1 AND 250),
  "connectionId" uuid,
  "environment" text NOT NULL CHECK (environment IN ('manual', 'test', 'live')),
  "productCodes" jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof("productCodes") = 'array' AND NOT jsonb_path_exists("productCodes", '$[*] ? (@.type() != "string")')),
  "capabilities" jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(capabilities) = 'object'),
  CONSTRAINT logistics_carrier_account_scope_key UNIQUE ("workspaceId", "projectId", "id"),
  CONSTRAINT logistics_carrier_account_code_key UNIQUE ("workspaceId", "projectId", "code"),
  CONSTRAINT logistics_carrier_account_project_fk FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CONSTRAINT logistics_carrier_account_carrier_fk FOREIGN KEY ("workspaceId", "projectId", "carrierId")
    REFERENCES "LogisticsCarrier" ("workspaceId", "projectId", "id") DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT logistics_carrier_account_connection_fk FOREIGN KEY ("workspaceId", "projectId", "connectionId")
    REFERENCES "Connection" ("workspaceId", "projectId", "id") DEFERRABLE INITIALLY DEFERRED,
  CHECK (environment <> 'manual' OR "connectionId" IS NULL)
);

CREATE TABLE "LogisticsShippingMethod" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "code" text NOT NULL CHECK (code COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  "name" text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  "active" boolean NOT NULL DEFAULT true,
  "version" int NOT NULL DEFAULT 1 CHECK (version > 0),
  "type" text NOT NULL CHECK (type IN ('standard', 'express', 'freight', 'pickup')),
  "accountId" uuid,
  "senderProfileId" uuid NOT NULL,
  "productCode" text CHECK (length(btrim("productCode")) BETWEEN 1 AND 120),
  "baseAmount" numeric(18,6) CHECK ("baseAmount" >= 0),
  "baseCurrency" text CHECK ("baseCurrency" COLLATE "C" ~ '^[A-Z]{3}$'),
  "taxClassId" uuid,
  "transitDays" int CHECK ("transitDays" >= 0),
  "insuranceText" text CHECK (length(btrim("insuranceText")) BETWEEN 1 AND 1000),
  "trackingRequired" boolean NOT NULL DEFAULT false,
  "mailEnabled" boolean NOT NULL DEFAULT false,
  "labelFormat" text CHECK ("labelFormat" = 'pdf'),
  "defaultPackagingId" uuid,
  CONSTRAINT logistics_shipping_method_scope_key UNIQUE ("workspaceId", "projectId", "id"),
  CONSTRAINT logistics_shipping_method_code_key UNIQUE ("workspaceId", "projectId", "code"),
  CONSTRAINT logistics_shipping_method_project_fk FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CONSTRAINT logistics_shipping_method_account_fk FOREIGN KEY ("workspaceId", "projectId", "accountId")
    REFERENCES "LogisticsCarrierAccount" ("workspaceId", "projectId", "id") DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT logistics_shipping_method_sender_fk FOREIGN KEY ("workspaceId", "projectId", "senderProfileId")
    REFERENCES "LogisticsSenderProfile" ("workspaceId", "projectId", "id") DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT logistics_shipping_method_tax_fk FOREIGN KEY ("workspaceId", "projectId", "taxClassId")
    REFERENCES "ErpTaxClass" ("workspaceId", "projectId", "id") DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT logistics_shipping_method_packaging_fk FOREIGN KEY ("workspaceId", "projectId", "defaultPackagingId")
    REFERENCES "LogisticsPackaging" ("workspaceId", "projectId", "id") DEFERRABLE INITIALLY DEFERRED,
  CHECK (("baseAmount" IS NULL) = ("baseCurrency" IS NULL)),
  CHECK ((type = 'pickup' AND "accountId" IS NULL AND "productCode" IS NULL AND NOT "trackingRequired"
    AND "labelFormat" IS NULL AND "insuranceText" IS NULL)
    OR (type <> 'pickup' AND "accountId" IS NOT NULL AND "productCode" IS NOT NULL))
);

CREATE TABLE "LogisticsShipmentMethod" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "shipmentId" uuid NOT NULL,
  "methodId" uuid NOT NULL,
  "snapshot" jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  "creationKey" text NOT NULL,
  "dispatchKey" text,
  "dispatchedAt" timestamptz(3),
  CONSTRAINT logistics_shipment_method_shipment_key UNIQUE ("workspaceId", "projectId", "shipmentId"),
  CONSTRAINT logistics_shipment_method_shipment_fk FOREIGN KEY ("projectId", "shipmentId") REFERENCES "FinanceShipment" ("projectId", id) ON DELETE CASCADE,
  CONSTRAINT logistics_shipment_method_catalog_fk FOREIGN KEY ("workspaceId", "projectId", "methodId")
    REFERENCES "LogisticsShippingMethod" ("workspaceId", "projectId", "id") DEFERRABLE INITIALLY DEFERRED,
  CHECK (("dispatchKey" IS NULL) = ("dispatchedAt" IS NULL))
);

CREATE FUNCTION logistics_shipment_method_preserve_dispatch()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD."dispatchedAt" IS NOT NULL AND
    ROW(OLD."dispatchKey", OLD."dispatchedAt") IS DISTINCT FROM
    ROW(NEW."dispatchKey", NEW."dispatchedAt")
  THEN
    RAISE EXCEPTION 'Shipment method dispatch evidence is immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER logistics_shipment_method_immutable_dispatch
BEFORE UPDATE ON "LogisticsShipmentMethod"
FOR EACH ROW EXECUTE FUNCTION logistics_shipment_method_preserve_dispatch();

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'LogisticsCarrier', 'LogisticsSenderProfile', 'LogisticsCarrierAccount',
    'LogisticsShippingMethod', 'LogisticsShipmentMethod'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY ap04_shipping_master_scope ON %I USING (
        "workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid
        AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid
      )', table_name
    );
  END LOOP;
END $$;

GRANT SELECT, INSERT ON "LogisticsCarrier", "LogisticsSenderProfile", "LogisticsCarrierAccount", "LogisticsShippingMethod", "LogisticsShipmentMethod" TO orbit_app;
GRANT UPDATE ("name", "active", "version", "logoFileId", "trackingUrlTemplate") ON "LogisticsCarrier" TO orbit_app;
GRANT UPDATE ("name", "active", "version", "address") ON "LogisticsSenderProfile" TO orbit_app;
GRANT UPDATE ("name", "active", "version", "carrierId", "customerNumber", "contractReference", "connectionId", "environment", "productCodes", "capabilities") ON "LogisticsCarrierAccount" TO orbit_app;
GRANT UPDATE ("name", "active", "version", "type", "accountId", "senderProfileId", "productCode", "baseAmount", "baseCurrency", "taxClassId", "transitDays", "insuranceText", "trackingRequired", "mailEnabled", "labelFormat", "defaultPackagingId") ON "LogisticsShippingMethod" TO orbit_app;
GRANT UPDATE ("dispatchKey", "dispatchedAt") ON "LogisticsShipmentMethod" TO orbit_app;

COMMIT;
