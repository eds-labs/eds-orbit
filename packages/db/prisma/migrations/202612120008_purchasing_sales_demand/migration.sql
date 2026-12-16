BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceSaleLine"
  ADD CONSTRAINT finance_sale_line_order_source_key
    UNIQUE ("workspaceId", "projectId", "orderId", id);

ALTER TABLE "PurchasingOrderDraft"
  ADD COLUMN "salesOrderId" uuid,
  ADD COLUMN "salesOrderLineId" uuid,
  ADD COLUMN "salesDemand" jsonb,
  ADD CONSTRAINT purchasing_draft_sales_demand_shape
    CHECK (
      ("salesOrderId" IS NULL AND "salesOrderLineId" IS NULL AND "salesDemand" IS NULL)
      OR
      ("salesOrderId" IS NOT NULL AND "salesOrderLineId" IS NOT NULL AND "salesDemand" IS NOT NULL
       AND jsonb_typeof("salesDemand") = 'object')
    ),
  ADD CONSTRAINT purchasing_draft_sales_demand_line
    FOREIGN KEY ("workspaceId", "projectId", "salesOrderId", "salesOrderLineId")
    REFERENCES "FinanceSaleLine" ("workspaceId", "projectId", "orderId", id)
    DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT purchasing_draft_sales_demand_key
    UNIQUE ("projectId", "salesOrderLineId");

CREATE INDEX purchasing_draft_sales_order_idx
  ON "PurchasingOrderDraft" ("projectId", "salesOrderId");

COMMIT;
