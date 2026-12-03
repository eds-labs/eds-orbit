BEGIN;
SET LOCAL lock_timeout = '10s';

-- Project cleanup removes source, price, supplier and list records in one transaction.
ALTER TABLE "PurchasingPriceListEdition"
  ALTER CONSTRAINT "PurchasingPriceListEdition_workspaceId_projectId_supplierI_fkey"
    DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE "PurchasingPriceListEntry"
  ALTER CONSTRAINT "PurchasingPriceListEntry_workspaceId_projectId_supplierId_fkey1"
    DEFERRABLE INITIALLY DEFERRED,
  ALTER CONSTRAINT "PurchasingPriceListEntry_workspaceId_projectId_sourceId_pr_fkey"
    DEFERRABLE INITIALLY DEFERRED;

COMMIT;
