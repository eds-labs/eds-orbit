BEGIN;
SET LOCAL lock_timeout = '10s';

-- Keep existing offers and lines intact. The optional hash compares requests
-- before defaults were resolved, so catalog changes cannot change a retry.
ALTER TABLE "FinanceSaleOffer"
  ADD COLUMN "requestHash" text,
  ADD CONSTRAINT "finance_sale_offer_request_hash_check"
    CHECK ("requestHash" COLLATE "C" ~ '^[0-9a-f]{64}$') NOT VALID;

-- Older readers and writers continue to use description as their line label.
ALTER TABLE "FinanceSaleLine"
  ADD COLUMN "articleName" text,
  ADD COLUMN "salesDescription" text,
  ADD CONSTRAINT "finance_sale_line_article_text_check"
    CHECK (
      ("articleName" IS NULL AND "salesDescription" IS NULL)
      OR ("articleName" IS NOT NULL AND length("articleName") BETWEEN 1 AND 500
        AND ("salesDescription" IS NULL OR length("salesDescription") <= 12000)
        AND ("itemId" IS NOT NULL OR "articleId" IS NOT NULL))
    ) NOT VALID;

COMMIT;
