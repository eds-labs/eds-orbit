BEGIN;

ALTER TABLE "FinanceCounterparty"
  ADD COLUMN kind text,
  ADD COLUMN "blockedAt" timestamptz(3),
  ADD CONSTRAINT "FinanceCounterparty_kind_check" CHECK (kind IN ('business', 'person'));

ALTER TABLE "BusinessPartnerAddress"
  ADD COLUMN audience text NOT NULL DEFAULT 'inventory',
  ADD COLUMN label text,
  ADD COLUMN "isDefault" boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT "BusinessPartnerAddress_audience_check" CHECK (audience IN ('inventory', 'crm'));


ALTER TABLE "BusinessPartnerAddress"
  DROP CONSTRAINT "BusinessPartnerAddress_postalCode_check",
  DROP CONSTRAINT "BusinessPartnerAddress_kind_check",
  ADD CONSTRAINT "BusinessPartnerAddress_postalCode_check" CHECK (
    length(btrim("postalCode")) BETWEEN (CASE WHEN audience = 'crm' THEN 0 ELSE 1 END) AND 40
  ),
  ADD CONSTRAINT "BusinessPartnerAddress_kind_check" CHECK (
    kind IN ('business', 'registered', 'postal', 'shipping')
    OR (audience = 'crm' AND kind IN ('main', 'billing', 'ordering', 'returns'))
  );

CREATE UNIQUE INDEX "BusinessPartnerAddress_one_default_per_kind"
  ON "BusinessPartnerAddress" ("projectId", "partnerId", audience, kind) WHERE "isDefault";

ALTER TABLE "BusinessPartnerContact"
  ADD COLUMN audience text NOT NULL DEFAULT 'inventory',
  ADD COLUMN salutation text,
  ADD COLUMN title text,
  ADD COLUMN "firstName" text,
  ADD COLUMN "lastName" text,
  ADD COLUMN mobile text,
  ADD COLUMN "preferredChannel" text,
  ADD CONSTRAINT "BusinessPartnerContact_audience_check" CHECK (audience IN ('inventory', 'crm')),
  ADD CONSTRAINT "BusinessPartnerContact_channel_check" CHECK ("preferredChannel" IN ('email', 'phone', 'mobile'));

ALTER TABLE "BusinessPartnerContact"
  DROP CONSTRAINT "BusinessPartnerContact_kind_check",
  DROP CONSTRAINT "BusinessPartnerContact_contact_present",
  ADD CONSTRAINT "BusinessPartnerContact_kind_check" CHECK (
    kind IN ('contact', 'general', 'support')
    OR (audience = 'crm' AND kind IN ('sales', 'purchasing', 'accounting', 'inside_sales'))
  ),
  ADD CONSTRAINT "BusinessPartnerContact_contact_present" CHECK (
    coalesce(nullif(btrim(name), ''), nullif(btrim(email), ''), nullif(btrim(phone), ''),
       nullif(btrim("firstName"), ''), nullif(btrim("lastName"), ''), nullif(btrim(mobile), '')) IS NOT NULL
  );

DROP INDEX "BusinessPartnerContact_one_preferred";
CREATE UNIQUE INDEX "BusinessPartnerContact_one_preferred"
  ON "BusinessPartnerContact" ("projectId", "partnerId", audience) WHERE preferred;

COMMIT;
