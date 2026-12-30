BEGIN;

ALTER TABLE "LogisticsShippingMethod"
  ADD COLUMN "dispatchMode" text,
  ADD COLUMN "carrierId" uuid,
  ADD COLUMN "warehouseId" uuid,
  ADD COLUMN "customerInformation" text CHECK (length(btrim("customerInformation")) BETWEEN 1 AND 1000),
  ADD CONSTRAINT logistics_shipping_method_carrier_fk FOREIGN KEY ("workspaceId", "projectId", "carrierId")
    REFERENCES "LogisticsCarrier" ("workspaceId", "projectId", "id") DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT logistics_shipping_method_warehouse_fk FOREIGN KEY ("workspaceId", "projectId", "warehouseId")
    REFERENCES "InventoryWarehouse" ("workspaceId", "projectId", "id") DEFERRABLE INITIALLY DEFERRED;

-- The ALTER above holds an exclusive table lock through COMMIT. Backfill as
-- the migrator while preserving account references, revisions and snapshots.
ALTER TABLE "LogisticsShippingMethod" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "LogisticsCarrierAccount" NO FORCE ROW LEVEL SECURITY;

UPDATE "LogisticsShippingMethod" AS method
SET "dispatchMode" = CASE WHEN account.environment = 'manual' THEN 'external' ELSE 'api' END
FROM "LogisticsCarrierAccount" AS account
WHERE (method."workspaceId", method."projectId", method."accountId")
    = (account."workspaceId", account."projectId", account.id);

UPDATE "LogisticsShippingMethod" SET "dispatchMode" = 'pickup' WHERE type = 'pickup';

ALTER TABLE "LogisticsCarrierAccount" FORCE ROW LEVEL SECURITY;
ALTER TABLE "LogisticsShippingMethod" FORCE ROW LEVEL SECURITY;

ALTER TABLE "LogisticsShippingMethod"
  DROP CONSTRAINT "LogisticsShippingMethod_check1",
  ADD CONSTRAINT logistics_shipping_method_dispatch_check CHECK (
    (
      type = 'pickup' AND ("dispatchMode" IS NULL OR "dispatchMode" = 'pickup')
      AND "accountId" IS NULL AND "carrierId" IS NULL AND "productCode" IS NULL
      AND NOT "trackingRequired" AND "labelFormat" IS NULL AND "insuranceText" IS NULL
    ) OR (
      type <> 'pickup' AND (
        ("dispatchMode" IS NULL AND "accountId" IS NOT NULL AND "productCode" IS NOT NULL)
        OR ("dispatchMode" = 'api' AND "dispatchMode" IS NOT NULL AND "accountId" IS NOT NULL)
        OR ("dispatchMode" IN ('manual', 'external') AND "dispatchMode" IS NOT NULL
            AND ("productCode" IS NULL OR "accountId" IS NOT NULL))
      )
    )
  );

GRANT UPDATE ("dispatchMode", "carrierId", "warehouseId", "customerInformation")
  ON "LogisticsShippingMethod" TO orbit_app;

COMMIT;
