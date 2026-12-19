BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "ErpTaxClass"
  ADD COLUMN "pricePreviewTaxBasisPoints" integer,
  ADD CONSTRAINT "erp_tax_class_price_preview_rate_range"
    CHECK ("pricePreviewTaxBasisPoints" BETWEEN 0 AND 10000);

COMMIT;
