BEGIN;

-- Historical rows retain their snapshot and acceptance. Their release is implicit.
ALTER TABLE "FinanceSaleOffer"
  ADD COLUMN "managedLifecycle" boolean NOT NULL DEFAULT false,
  ADD COLUMN "releasedAt" timestamptz(3),
  ADD COLUMN "releasedBy" text,
  ADD COLUMN "rejectedAt" timestamptz(3),
  ADD COLUMN "rejectedBy" text,
  ADD COLUMN "validThrough" date,
  ADD CONSTRAINT finance_offer_lifecycle_consistent CHECK (
    ("releasedAt" IS NULL) = ("releasedBy" IS NULL)
    AND ("rejectedAt" IS NULL) = ("rejectedBy" IS NULL)
    AND ("acceptedAt" IS NULL OR "rejectedAt" IS NULL)
    AND (
      ("managedLifecycle" AND ("releasedAt" IS NOT NULL OR ("acceptedAt" IS NULL AND "rejectedAt" IS NULL)))
      OR (NOT "managedLifecycle" AND "releasedAt" IS NULL AND "validThrough" IS NULL)
    )
  );

ALTER TABLE "FinanceSaleLine"
  ADD COLUMN "sourceOfferLineId" uuid;

-- Saved revisions stay immutable. Only the lifecycle facts can advance.
CREATE FUNCTION finance_offer_revision_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF ROW(OLD.id, OLD."workspaceId", OLD."projectId", OLD."companyId", OLD."externalKey",
         OLD.revision, OLD."createdAt", OLD.snapshot, OLD."requestHash",
         OLD."managedLifecycle", OLD."validThrough")
    IS DISTINCT FROM
     ROW(NEW.id, NEW."workspaceId", NEW."projectId", NEW."companyId", NEW."externalKey",
         NEW.revision, NEW."createdAt", NEW.snapshot, NEW."requestHash",
         NEW."managedLifecycle", NEW."validThrough")
    OR (OLD."releasedAt" IS NOT NULL AND ROW(OLD."releasedAt", OLD."releasedBy")
      IS DISTINCT FROM ROW(NEW."releasedAt", NEW."releasedBy"))
    OR (OLD."acceptedAt" IS NOT NULL AND ROW(OLD."acceptedAt", OLD."acceptedBy")
      IS DISTINCT FROM ROW(NEW."acceptedAt", NEW."acceptedBy"))
    OR (OLD."rejectedAt" IS NOT NULL AND ROW(OLD."rejectedAt", OLD."rejectedBy")
      IS DISTINCT FROM ROW(NEW."rejectedAt", NEW."rejectedBy")) THEN
    RAISE EXCEPTION 'SALE_OFFER_REVISION_IMMUTABLE' USING ERRCODE = '23514';
  END IF;

  -- Protect managed expiry from writers that still use the old API binary.
  IF NEW."validThrough" < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date
    AND ((NEW."releasedAt" IS NOT NULL AND OLD."releasedAt" IS NULL)
      OR (NEW."acceptedAt" IS NOT NULL AND OLD."acceptedAt" IS NULL)
      OR (NEW."rejectedAt" IS NOT NULL AND OLD."rejectedAt" IS NULL)) THEN
    RAISE EXCEPTION 'SALE_OFFER_EXPIRED' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_offer_revision_immutable
BEFORE UPDATE ON "FinanceSaleOffer"
FOR EACH ROW EXECUTE FUNCTION finance_offer_revision_immutable();

CREATE FUNCTION finance_sale_offer_line_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW."sourceOfferLineId" IS DISTINCT FROM OLD."sourceOfferLineId" THEN
    RAISE EXCEPTION 'SALE_SOURCE_OFFER_LINE_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_sale_offer_line_immutable
BEFORE UPDATE OF "sourceOfferLineId" ON "FinanceSaleLine"
FOR EACH ROW EXECUTE FUNCTION finance_sale_offer_line_immutable();

COMMIT;
