BEGIN;

ALTER TABLE "LogisticsShippingMethod" ADD COLUMN "weightRequired" BOOLEAN NOT NULL DEFAULT true;
GRANT UPDATE ("weightRequired") ON "LogisticsShippingMethod" TO orbit_app;

COMMIT;
