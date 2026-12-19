BEGIN;
SET LOCAL lock_timeout = '10s';

GRANT UPDATE ("supplierSku", "supplierSkuNormalized")
  ON "PurchasingSupplierSource" TO orbit_app;

COMMIT;
