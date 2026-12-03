BEGIN;
SET LOCAL lock_timeout = '10s';

-- Enforce historical references at commit, after the project cascade has
-- removed both the draft lines and the independently owned source rows.
ALTER TABLE "PurchasingOrderDraft"
  ALTER CONSTRAINT "PurchasingOrderDraft_workspaceId_projectId_supplierId_fkey"
    DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "PurchasingOrderDraftLine"
  ALTER CONSTRAINT "PurchasingOrderDraftLine_workspaceId_projectId_articleId_fkey"
    DEFERRABLE INITIALLY DEFERRED,
  ALTER CONSTRAINT "PurchasingOrderDraftLine_workspaceId_projectId_supplierSou_fkey"
    DEFERRABLE INITIALLY DEFERRED,
  ALTER CONSTRAINT "PurchasingOrderDraftLine_projectId_supplierSourceId_source_fkey"
    DEFERRABLE INITIALLY DEFERRED;

COMMIT;
