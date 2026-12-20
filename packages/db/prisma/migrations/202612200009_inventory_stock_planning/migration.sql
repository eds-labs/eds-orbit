BEGIN;

CREATE TABLE "InventoryStockPolicy" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "warehouseId" uuid NOT NULL,
  "unitCode" text NOT NULL CHECK (btrim("unitCode") <> ''),
  minimum integer NOT NULL CHECK (minimum BETWEEN 0 AND 2147483647),
  "reorderPoint" integer NOT NULL CHECK ("reorderPoint" BETWEEN 0 AND 2147483647),
  maximum integer NOT NULL CHECK (maximum BETWEEN 0 AND 2147483647),
  "safetyStock" integer NOT NULL CHECK ("safetyStock" BETWEEN 0 AND 2147483647),
  "minimumOrder" integer NOT NULL CHECK ("minimumOrder" BETWEEN 1 AND 2147483647),
  multiple integer NOT NULL CHECK (multiple BETWEEN 1 AND 2147483647),
  "orderLot" integer CHECK ("orderLot" BETWEEN 1 AND 2147483647),
  "salesWindowDays" integer NOT NULL CHECK ("salesWindowDays" BETWEEN 1 AND 365),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  "updatedBy" text NOT NULL,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT current_timestamp,
  CONSTRAINT inventory_stock_policy_scope_key UNIQUE ("workspaceId", "projectId", "articleId", "warehouseId"),
  CONSTRAINT inventory_stock_policy_reference_key UNIQUE ("workspaceId", "projectId", "articleId", "warehouseId", id),
  CONSTRAINT inventory_stock_policy_article_fkey FOREIGN KEY ("workspaceId", "projectId", "articleId")
    REFERENCES "InventoryArticle" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT inventory_stock_policy_warehouse_fkey FOREIGN KEY ("workspaceId", "projectId", "warehouseId")
    REFERENCES "InventoryWarehouse" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CHECK (minimum <= "reorderPoint" AND "reorderPoint" <= maximum AND "safetyStock" <= minimum)
);

CREATE FUNCTION inventory_stock_policy_version_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.version <> 1)
    OR (TG_OP = 'UPDATE' AND NEW.version::bigint <> OLD.version::bigint + 1) THEN
    RAISE EXCEPTION 'Invalid stock policy version' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER inventory_stock_policy_version
  BEFORE INSERT OR UPDATE ON "InventoryStockPolicy"
  FOR EACH ROW EXECUTE FUNCTION inventory_stock_policy_version_guard();

ALTER TABLE "PurchasingOrderDraft"
  ADD COLUMN "planningWarehouseId" uuid,
  ADD CONSTRAINT purchasing_order_draft_planning_warehouse_fkey
    FOREIGN KEY ("workspaceId", "projectId", "planningWarehouseId")
    REFERENCES "InventoryWarehouse" ("workspaceId", "projectId", id)
    DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "PurchasingOrder"
  ADD COLUMN "planningWarehouseId" uuid,
  ADD CONSTRAINT purchasing_order_planning_warehouse_fkey
    FOREIGN KEY ("workspaceId", "projectId", "planningWarehouseId")
    REFERENCES "InventoryWarehouse" ("workspaceId", "projectId", id)
    DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX purchasing_order_draft_planning_warehouse_idx
  ON "PurchasingOrderDraft" ("workspaceId", "projectId", "planningWarehouseId")
  WHERE "planningWarehouseId" IS NOT NULL;
CREATE INDEX purchasing_order_planning_warehouse_idx
  ON "PurchasingOrder" ("workspaceId", "projectId", "planningWarehouseId")
  WHERE "planningWarehouseId" IS NOT NULL;

CREATE TABLE "InventoryReplenishmentProposal" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "warehouseId" uuid NOT NULL,
  "policyId" uuid NOT NULL,
  "policyVersion" integer NOT NULL CHECK ("policyVersion" > 0),
  "unitCode" text NOT NULL CHECK (btrim("unitCode") <> ''),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 2147483647),
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT current_timestamp,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'accepted')),
  "purchasingDraftId" uuid UNIQUE,
  "closedBy" text,
  "closedAt" timestamptz(3),
  CONSTRAINT inventory_replenishment_request_key UNIQUE ("workspaceId", "projectId", "requestId"),
  CONSTRAINT inventory_replenishment_purchasing_draft_fkey FOREIGN KEY ("workspaceId", "projectId", "purchasingDraftId")
    REFERENCES "PurchasingOrderDraft" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT inventory_replenishment_policy_fkey FOREIGN KEY ("workspaceId", "projectId", "articleId", "warehouseId", "policyId")
    REFERENCES "InventoryStockPolicy" ("workspaceId", "projectId", "articleId", "warehouseId", id) ON DELETE CASCADE,
  CHECK ((status = 'accepted') = ("purchasingDraftId" IS NOT NULL)),
  CHECK (
    (status = 'open' AND "closedBy" IS NULL AND "closedAt" IS NULL)
    OR (status <> 'open' AND "closedBy" IS NOT NULL AND "closedAt" IS NOT NULL AND "closedAt" >= "createdAt")
  )
);

CREATE UNIQUE INDEX inventory_replenishment_open_scope_idx
  ON "InventoryReplenishmentProposal" ("workspaceId", "projectId", "articleId", "warehouseId")
  WHERE status = 'open';
CREATE INDEX inventory_replenishment_history_idx
  ON "InventoryReplenishmentProposal" ("workspaceId", "projectId", "articleId", "warehouseId", "createdAt", id);

CREATE FUNCTION inventory_replenishment_progress_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.status <> 'open')
    OR (TG_OP = 'UPDATE' AND (OLD.status <> 'open' OR NEW.status = 'open')) THEN
    RAISE EXCEPTION 'Invalid replenishment proposal progress' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER inventory_replenishment_progress
  BEFORE INSERT OR UPDATE ON "InventoryReplenishmentProposal"
  FOR EACH ROW EXECUTE FUNCTION inventory_replenishment_progress_guard();

ALTER TABLE "InventoryStockPolicy" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InventoryStockPolicy" FORCE ROW LEVEL SECURITY;
CREATE POLICY inventory_stock_policy_scope ON "InventoryStockPolicy"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

ALTER TABLE "InventoryReplenishmentProposal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InventoryReplenishmentProposal" FORCE ROW LEVEL SECURITY;
CREATE POLICY inventory_replenishment_proposal_scope ON "InventoryReplenishmentProposal"
  USING (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  )
  WITH CHECK (
    "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
  );

GRANT SELECT, INSERT ON "InventoryStockPolicy", "InventoryReplenishmentProposal" TO orbit_app;
GRANT UPDATE ("unitCode", minimum, "reorderPoint", maximum, "safetyStock", "minimumOrder", multiple, "orderLot",
  "salesWindowDays", version, "updatedBy", "updatedAt") ON "InventoryStockPolicy" TO orbit_app;
GRANT UPDATE (status, "closedBy", "closedAt", "purchasingDraftId") ON "InventoryReplenishmentProposal" TO orbit_app;

COMMIT;
