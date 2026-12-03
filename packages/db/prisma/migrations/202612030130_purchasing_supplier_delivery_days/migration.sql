BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSupplier"
  ADD COLUMN "deliveryWeekdayMask" integer,
  ADD CONSTRAINT purchasing_supplier_delivery_weekdays_valid
    CHECK ("deliveryWeekdayMask" BETWEEN 1 AND 127);

ALTER TABLE "PurchasingOrder"
  ADD COLUMN "deliverySchedule" jsonb,
  ADD CONSTRAINT purchasing_order_delivery_schedule_object
    CHECK (jsonb_typeof("deliverySchedule") = 'object');

GRANT UPDATE ("deliveryWeekdayMask") ON "PurchasingSupplier" TO orbit_app;

COMMIT;
