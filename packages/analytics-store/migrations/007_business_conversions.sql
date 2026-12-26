BEGIN;
ALTER TABLE analytics.conversion_keys
  ADD COLUMN payload_fingerprint text,
  ADD CONSTRAINT conversion_key_fingerprint_hex CHECK (payload_fingerprint IS NULL OR payload_fingerprint ~ '^[0-9a-f]{64}$');

ALTER TABLE analytics.conversion_facts
  ADD COLUMN business_version smallint,
  ADD COLUMN outcome_kind text,
  ADD COLUMN currency_exponent smallint,
  ADD CONSTRAINT conversion_business_evidence CHECK (
    (business_version IS NULL AND outcome_kind IS NULL AND currency_exponent IS NULL) OR
    (business_version IS NOT NULL AND business_version = 2 AND source = 'server'
      AND outcome_kind IS NOT NULL
      AND outcome_kind IN ('registration_completed', 'order_completed', 'payment_completed', 'subscription_activated')
      AND ((value_minor IS NULL AND currency_exponent IS NULL) OR
           (value_minor IS NOT NULL AND currency_exponent IS NOT NULL AND currency_exponent BETWEEN 0 AND 4))
      AND (outcome_kind <> 'payment_completed' OR (value_minor IS NOT NULL AND value_minor > 0))
      AND (outcome_kind IN ('order_completed', 'payment_completed') OR value_minor IS NULL))
  );
COMMIT;
