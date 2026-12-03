BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceSaleOrder" ADD COLUMN "directFulfillment" boolean NOT NULL DEFAULT false;
ALTER TABLE "FinanceDelivery" ADD COLUMN "directFulfillment" boolean NOT NULL DEFAULT false;

ALTER TABLE "FinanceShipment" DROP CONSTRAINT "FinanceShipment_bookingState_check";
ALTER TABLE "FinanceShipment" ADD CONSTRAINT "FinanceShipment_bookingState_check"
  CHECK ("bookingState" IN ('pending', 'booking', 'uncertain', 'booked', 'supplier_dispatched'));
ALTER TABLE "FinanceShipment" ADD CONSTRAINT "FinanceShipment_supplier_dispatch_check"
  CHECK ("bookingState" <> 'supplier_dispatched' OR (
    "originShipmentId" IS NULL AND "bookingId" IS NULL AND "labelFileId" IS NULL
    AND "leaseToken" IS NULL AND "leaseUntil" IS NULL AND "costMinor" IS NULL AND currency IS NULL
    AND "trackingNumber" IS NOT NULL AND length(btrim("trackingNumber")) > 0
  ));

CREATE UNIQUE INDEX "FinanceShipment_supplier_delivery_idx"
  ON "FinanceShipment" ("projectId", "deliveryId") WHERE "bookingState" = 'supplier_dispatched';

CREATE TABLE "LogisticsDirectFulfillment" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "salesOrderId" uuid NOT NULL,
  "deliveryId" uuid,
  "shipmentId" uuid,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL,
  "releaseHash" text,
  "dispatchHash" text,
  "cancelHash" text,
  state text NOT NULL DEFAULT 'requested',
  version integer NOT NULL DEFAULT 1,
  country text NOT NULL,
  address jsonb NOT NULL,
  lines jsonb NOT NULL,
  quote jsonb,
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId", "salesOrderId") REFERENCES "FinanceSaleOrder" ("projectId", id),
  FOREIGN KEY ("projectId", "deliveryId") REFERENCES "FinanceDelivery" ("projectId", id),
  FOREIGN KEY ("projectId", "shipmentId") REFERENCES "FinanceShipment" ("projectId", id),
  UNIQUE ("projectId", "requestId"),
  UNIQUE ("projectId", "shipmentId"),
  CHECK (version > 0 AND country ~ '^[A-Z]{2}$' AND jsonb_typeof(address) = 'object'
    AND jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 100),
  CHECK ((quote IS NULL) = ("releaseHash" IS NULL)),
  CHECK (CASE state
    WHEN 'requested' THEN quote IS NULL AND num_nonnulls("deliveryId", "shipmentId", "dispatchHash", "cancelHash") = 0
    WHEN 'released' THEN quote IS NOT NULL AND num_nonnulls("deliveryId", "shipmentId", "dispatchHash", "cancelHash") = 0
    WHEN 'dispatched' THEN quote IS NOT NULL AND num_nonnulls("deliveryId", "shipmentId", "dispatchHash") = 3 AND "cancelHash" IS NULL
    WHEN 'cancelled' THEN num_nonnulls("deliveryId", "shipmentId", "dispatchHash") = 0 AND "cancelHash" IS NOT NULL
    ELSE false END)
);

CREATE UNIQUE INDEX "LogisticsDirectFulfillment_active_order_idx"
  ON "LogisticsDirectFulfillment" ("projectId", "salesOrderId") WHERE state <> 'cancelled';
CREATE INDEX "LogisticsDirectFulfillment_sales_history_idx"
  ON "LogisticsDirectFulfillment" ("projectId", "salesOrderId", "createdAt" DESC, id DESC);
CREATE INDEX "LogisticsDirectFulfillment_queue_idx"
  ON "LogisticsDirectFulfillment" ("projectId", state, "createdAt" DESC, id DESC);

ALTER TABLE "LogisticsDirectFulfillment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LogisticsDirectFulfillment" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "LogisticsDirectFulfillment"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);
GRANT SELECT, INSERT ON "LogisticsDirectFulfillment" TO orbit_app;
GRANT UPDATE ("deliveryId", "shipmentId", "releaseHash", "dispatchHash", "cancelHash", state, version, quote)
  ON "LogisticsDirectFulfillment" TO orbit_app;

COMMIT;
