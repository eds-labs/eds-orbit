BEGIN;

-- Legacy integers widen exactly without backfilling or reinterpreting their
-- unit. Inventory stock and movement counters retain their existing types.
ALTER TABLE "FinanceSaleLine"
  ALTER COLUMN quantity TYPE numeric(16,6),
  ALTER COLUMN reserved TYPE numeric(16,6),
  ALTER COLUMN delivered TYPE numeric(16,6),
  ALTER COLUMN canceled TYPE numeric(16,6),
  ADD COLUMN "unitSnapshot" jsonb,
  ADD CONSTRAINT finance_sale_unit_snapshot_shape CHECK (
    "unitSnapshot" IS NULL OR jsonb_typeof("unitSnapshot") = 'object'
  ),
  ADD CONSTRAINT finance_sale_whole_legacy_stock CHECK (
    ("itemId" IS NULL AND "setVersionId" IS NULL)
    OR ("itemId" IS NOT NULL AND "unitSnapshot" IS NOT NULL)
    OR (quantity = trunc(quantity) AND reserved = trunc(reserved)
      AND delivered = trunc(delivered) AND canceled = trunc(canceled))
  );

CREATE FUNCTION finance_sale_unit_snapshot_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD."unitSnapshot" IS DISTINCT FROM NEW."unitSnapshot" THEN
    RAISE EXCEPTION 'SALE_UNIT_SNAPSHOT_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_sale_unit_snapshot_immutable
BEFORE UPDATE OF "unitSnapshot" ON "FinanceSaleLine"
FOR EACH ROW EXECUTE FUNCTION finance_sale_unit_snapshot_immutable();

COMMIT;
