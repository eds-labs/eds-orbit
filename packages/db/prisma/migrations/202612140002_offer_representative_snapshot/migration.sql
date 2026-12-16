BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceSaleOrder" ADD COLUMN "offerRepresentativeSnapshot" jsonb;
ALTER TABLE "FinanceSaleOrder"
  ADD CONSTRAINT sale_order_offer_representative_snapshot_shape CHECK (
    "offerRepresentativeSnapshot" IS NULL OR (
      "offerId" IS NOT NULL AND "releaseVersion" IS NULL
      AND jsonb_typeof("offerRepresentativeSnapshot") = 'object'
      AND coalesce("offerRepresentativeSnapshot"->>'status' IN (
        'assigned', 'unassigned', 'unavailable'
      ), false)
    )
  );

CREATE FUNCTION finance_sale_order_offer_representative_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW."offerRepresentativeSnapshot" IS DISTINCT FROM OLD."offerRepresentativeSnapshot"
    OR (OLD."offerRepresentativeSnapshot" IS NOT NULL AND
       ROW(NEW."offerId", NEW."createdAt") IS DISTINCT FROM ROW(OLD."offerId", OLD."createdAt"))
  THEN
    RAISE EXCEPTION 'SALE_ORDER_OFFER_REPRESENTATIVE_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_sale_order_offer_representative_immutable
BEFORE UPDATE OF "offerRepresentativeSnapshot", "offerId", "createdAt" ON "FinanceSaleOrder"
FOR EACH ROW EXECUTE FUNCTION finance_sale_order_offer_representative_immutable();

COMMIT;
