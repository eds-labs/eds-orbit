BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "PurchasingSourcePrice"
  ADD COLUMN "publicationRequestId" uuid,
  ADD COLUMN "publicationRequestHash" text,
  ADD COLUMN "publicationReason" text,
  ADD CONSTRAINT purchasing_price_publication_request_check CHECK (
    ("publicationRequestId" IS NULL AND "publicationRequestHash" IS NULL)
    OR (
      "publicationRequestId" IS NOT NULL
      AND "publicationRequestHash" IS NOT NULL
      AND "publicationRequestHash" COLLATE "C" ~ '^[0-9a-f]{64}$'
      AND "publicationReason" IS NOT NULL
    )
  ),
  ADD CONSTRAINT purchasing_price_publication_reason_check CHECK (
    "publicationReason" IS NULL OR char_length(btrim("publicationReason")) BETWEEN 1 AND 300
  );

CREATE UNIQUE INDEX purchasing_price_publication_request_key
  ON "PurchasingSourcePrice" ("projectId", "publicationRequestId")
  WHERE "publicationRequestId" IS NOT NULL;

COMMIT;
