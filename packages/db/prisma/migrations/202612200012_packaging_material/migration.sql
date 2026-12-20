BEGIN;

CREATE TABLE "LogisticsPackaging" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  code text NOT NULL CHECK (code COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  type text NOT NULL CHECK (type IN ('carton','pallet','envelope')),
  "innerLengthMm" int NOT NULL CHECK ("innerLengthMm" > 0),
  "innerWidthMm" int NOT NULL CHECK ("innerWidthMm" > 0),
  "innerHeightMm" int NOT NULL CHECK ("innerHeightMm" > 0),
  "outerLengthMm" int NOT NULL CHECK ("outerLengthMm" BETWEEN "innerLengthMm" AND 100000),
  "outerWidthMm" int NOT NULL CHECK ("outerWidthMm" BETWEEN "innerWidthMm" AND 100000),
  "outerHeightMm" int NOT NULL CHECK ("outerHeightMm" BETWEEN "innerHeightMm" AND 100000),
  "tareGrams" int NOT NULL CHECK ("tareGrams" >= 0),
  "maxPayloadGrams" int NOT NULL CHECK ("maxPayloadGrams" > 0),
  "costAmount" numeric(18,6) CHECK ("costAmount" >= 0 AND "costAmount" < 1000000000000),
  "costCurrency" text CHECK ("costCurrency" COLLATE "C" ~ '^[A-Z]{3}$'),
  "compatibleServices" jsonb NOT NULL DEFAULT '[]' CHECK (
    jsonb_typeof("compatibleServices") = 'array'
    AND NOT jsonb_path_exists("compatibleServices", '$[*] ? (@.type() != "string")')
  ),
  "materialArticleId" uuid,
  "trackMaterial" boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  active boolean NOT NULL DEFAULT true,
  CHECK (("costAmount" IS NULL) = ("costCurrency" IS NULL)),
  CHECK (NOT "trackMaterial" OR "materialArticleId" IS NOT NULL),
  CONSTRAINT logistics_packaging_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT logistics_packaging_code_key UNIQUE ("workspaceId", "projectId", code),
  CONSTRAINT logistics_packaging_project_fk FOREIGN KEY ("workspaceId", "projectId")
    REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  CONSTRAINT logistics_packaging_article_fk FOREIGN KEY ("workspaceId", "projectId", "materialArticleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE "LogisticsPackagingPreference" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "unitCode" text NOT NULL,
  "packagingId" uuid,
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  CONSTRAINT logistics_packaging_preference_unit_key UNIQUE ("workspaceId", "projectId", "articleId", "unitCode"),
  CONSTRAINT logistics_packaging_preference_article_fk FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT logistics_packaging_preference_unit_fk FOREIGN KEY ("workspaceId", "projectId", "unitCode")
    REFERENCES "InventoryUnit" ("workspaceId", "projectId", code) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT logistics_packaging_preference_package_fk FOREIGN KEY ("workspaceId", "projectId", "packagingId")
    REFERENCES "LogisticsPackaging" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE "LogisticsShipmentPackaging" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "shipmentId" uuid NOT NULL,
  "packagingId" uuid NOT NULL,
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  "selectionKey" text NOT NULL,
  "materialItemId" uuid,
  "consumptionMovementId" uuid,
  "returnMovementId" uuid,
  "confirmedAt" timestamptz(3),
  "returnedAt" timestamptz(3),
  "confirmationKey" text,
  "returnKey" text,
  CHECK (("confirmedAt" IS NULL) = ("confirmationKey" IS NULL)),
  CHECK (("materialItemId" IS NULL) = ("consumptionMovementId" IS NULL)),
  CHECK ("consumptionMovementId" IS NULL OR "confirmedAt" IS NOT NULL),
  CHECK (("returnedAt" IS NULL) = ("returnKey" IS NULL)),
  CHECK ("returnMovementId" IS NULL OR ("returnedAt" IS NOT NULL AND "returnMovementId" <> "consumptionMovementId")),
  CHECK ("returnedAt" IS NULL OR ("confirmedAt" IS NOT NULL AND "returnedAt" >= "confirmedAt"
    AND (("consumptionMovementId" IS NULL) = ("returnMovementId" IS NULL)))),
  CONSTRAINT logistics_shipment_packaging_shipment_key UNIQUE ("workspaceId", "projectId", "shipmentId"),
  CONSTRAINT logistics_shipment_packaging_consumption_key UNIQUE ("consumptionMovementId"),
  CONSTRAINT logistics_shipment_packaging_return_key UNIQUE ("returnMovementId"),
  CONSTRAINT logistics_shipment_packaging_shipment_fk FOREIGN KEY ("projectId", "shipmentId")
    REFERENCES "FinanceShipment" ("projectId", id) ON DELETE CASCADE,
  CONSTRAINT logistics_shipment_packaging_package_fk FOREIGN KEY ("workspaceId", "projectId", "packagingId")
    REFERENCES "LogisticsPackaging" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT logistics_shipment_packaging_item_fk FOREIGN KEY ("workspaceId", "projectId", "materialItemId")
    REFERENCES "FinanceStockItem" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT logistics_shipment_packaging_consume_fk FOREIGN KEY ("workspaceId", "projectId", "materialItemId", "consumptionMovementId")
    REFERENCES "FinanceStockMovement" ("workspaceId", "projectId", "itemId", id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT logistics_shipment_packaging_return_fk FOREIGN KEY ("workspaceId", "projectId", "materialItemId", "returnMovementId")
    REFERENCES "FinanceStockMovement" ("workspaceId", "projectId", "itemId", id) DEFERRABLE INITIALLY DEFERRED
);

CREATE FUNCTION logistics_shipment_packaging_preserve_evidence()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD."confirmedAt" IS NOT NULL AND
    ROW(OLD."materialItemId", OLD."consumptionMovementId", OLD."confirmedAt", OLD."confirmationKey")
      IS DISTINCT FROM
    ROW(NEW."materialItemId", NEW."consumptionMovementId", NEW."confirmedAt", NEW."confirmationKey")
  THEN
    RAISE EXCEPTION 'Shipment packaging confirmation is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."returnedAt" IS NOT NULL AND
    ROW(OLD."returnMovementId", OLD."returnedAt", OLD."returnKey") IS DISTINCT FROM
    ROW(NEW."returnMovementId", NEW."returnedAt", NEW."returnKey")
  THEN
    RAISE EXCEPTION 'Shipment packaging return is immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER logistics_shipment_packaging_immutable_evidence
BEFORE UPDATE ON "LogisticsShipmentPackaging"
FOR EACH ROW EXECUTE FUNCTION logistics_shipment_packaging_preserve_evidence();

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['LogisticsPackaging','LogisticsPackagingPreference','LogisticsShipmentPackaging'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY ap04_packaging_scope ON %I USING (
        "workspaceId" = nullif(current_setting(''app.workspace_id'', true), '''')::uuid
        AND "projectId" = nullif(current_setting(''app.project_id'', true), '''')::uuid
      )', table_name
    );
  END LOOP;
END $$;

GRANT SELECT, INSERT ON "LogisticsPackaging", "LogisticsPackagingPreference", "LogisticsShipmentPackaging" TO orbit_app;
GRANT UPDATE (name, type, "innerLengthMm", "innerWidthMm", "innerHeightMm",
  "outerLengthMm", "outerWidthMm", "outerHeightMm", "tareGrams", "maxPayloadGrams", "costAmount",
  "costCurrency", "compatibleServices", "materialArticleId", "trackMaterial", version, active)
  ON "LogisticsPackaging" TO orbit_app;
GRANT UPDATE ("packagingId", version) ON "LogisticsPackagingPreference" TO orbit_app;
GRANT UPDATE ("materialItemId", "consumptionMovementId", "returnMovementId",
  "confirmedAt", "returnedAt", "confirmationKey", "returnKey")
  ON "LogisticsShipmentPackaging" TO orbit_app;

COMMIT;
