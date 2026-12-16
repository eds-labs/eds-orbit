BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "FinanceInvoice"
  ADD CONSTRAINT finance_refund_credit_scope_key UNIQUE ("workspaceId", "projectId", id);
ALTER TABLE "FinancePayment"
  ADD CONSTRAINT finance_refund_payment_scope_key UNIQUE ("workspaceId", "projectId", id);

CREATE TABLE "FinanceRefundIntent" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "creditInvoiceId" uuid NOT NULL,
  currency text NOT NULL,
  "amountMicros" bigint NOT NULL CHECK ("amountMicros" > 0),
  status text NOT NULL DEFAULT 'prepared'
    CHECK (status IN ('prepared', 'approved', 'unknown', 'failed', 'executed')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
  "paymentId" uuid,
  "externalReference" text,
  "externalReferenceKey" text,
  "createdBy" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT finance_refund_intent_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT finance_refund_external_reference_key UNIQUE ("projectId", "externalReferenceKey"),
  CONSTRAINT finance_refund_intent_payment_key UNIQUE ("projectId", "paymentId"),
  CONSTRAINT finance_refund_credit_fk FOREIGN KEY ("workspaceId", "projectId", "creditInvoiceId")
    REFERENCES "FinanceInvoice" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT finance_refund_payment_fk FOREIGN KEY ("workspaceId", "projectId", "paymentId")
    REFERENCES "FinancePayment" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT finance_refund_execution_complete CHECK (
    (status = 'executed' AND "paymentId" IS NOT NULL AND "externalReference" IS NOT NULL
      AND "externalReference" = btrim("externalReference")
      AND "externalReference" ~ '^[ -~]{1,200}$'
      AND "externalReferenceKey" IS NOT NULL
      AND "externalReferenceKey" = lower("externalReference"))
    OR (status <> 'executed' AND "paymentId" IS NULL
      AND "externalReference" IS NULL AND "externalReferenceKey" IS NULL)
  )
);
CREATE INDEX finance_refund_credit_idx
  ON "FinanceRefundIntent" ("workspaceId", "projectId", "creditInvoiceId", "createdAt");
CREATE UNIQUE INDEX finance_refund_one_active_credit
  ON "FinanceRefundIntent" ("workspaceId", "projectId", "creditInvoiceId")
  WHERE status IN ('prepared', 'approved', 'unknown');

ALTER TABLE "FinancePayment"
  ADD COLUMN "refundIntentId" uuid,
  ADD CONSTRAINT finance_payment_refund_intent_key UNIQUE ("projectId", "refundIntentId"),
  ADD CONSTRAINT finance_payment_refund_intent_fk FOREIGN KEY ("workspaceId", "projectId", "refundIntentId")
    REFERENCES "FinanceRefundIntent" ("workspaceId", "projectId", id) ON DELETE CASCADE;

CREATE INDEX finance_outgoing_reference_idx
  ON "FinancePayment" ("projectId", lower(btrim(reference)))
  WHERE direction = 'outgoing' AND reference IS NOT NULL;

CREATE TABLE "FinanceRefundEvent" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "refundIntentId" uuid NOT NULL,
  "requestId" uuid NOT NULL,
  "requestHash" text NOT NULL CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
  status text NOT NULL CHECK (status IN ('prepared', 'approved', 'unknown', 'failed', 'executed')),
  "actorId" text NOT NULL,
  "occurredAt" timestamptz(3) NOT NULL DEFAULT now(),
  "evidenceReference" text CHECK ("evidenceReference" ~ '^[ -~]{1,200}$' AND btrim("evidenceReference") <> ''),
  reason text CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
  "paymentId" uuid,
  "externalReference" text,
  CONSTRAINT finance_refund_event_request_key UNIQUE ("projectId", "requestId"),
  CONSTRAINT finance_refund_event_state_key UNIQUE ("projectId", "refundIntentId", status),
  CONSTRAINT finance_refund_event_intent_fk FOREIGN KEY ("workspaceId", "projectId", "refundIntentId")
    REFERENCES "FinanceRefundIntent" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT finance_refund_event_payment_fk FOREIGN KEY ("workspaceId", "projectId", "paymentId")
    REFERENCES "FinancePayment" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  CONSTRAINT finance_refund_event_evidence_required CHECK (
    (
      status NOT IN ('unknown', 'failed')
      OR ("evidenceReference" IS NOT NULL AND reason IS NOT NULL)
    )
    AND (
      (status = 'executed' AND "paymentId" IS NOT NULL AND "externalReference" IS NOT NULL)
      OR (status <> 'executed' AND "paymentId" IS NULL AND "externalReference" IS NULL)
    )
  )
);
CREATE INDEX finance_refund_event_intent_idx
  ON "FinanceRefundEvent" ("workspaceId", "projectId", "refundIntentId", "occurredAt");

DO $policies$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['FinanceRefundIntent', 'FinanceRefundEvent'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', target);
    EXECUTE format($policy$
      CREATE POLICY tenant ON %I USING (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      )
    $policy$, target);
  END LOOP;
END;
$policies$;

CREATE FUNCTION finance_validate_refund_intent() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  credit "FinanceInvoice"%ROWTYPE;
  already_used numeric;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId"::text || ':' || NEW."projectId"::text, 0));
  SELECT * INTO credit FROM "FinanceInvoice"
  WHERE ("workspaceId", "projectId", id) = (NEW."workspaceId", NEW."projectId", NEW."creditInvoiceId");
  IF NOT FOUND OR credit.kind <> 'credit_note' OR credit.direction <> 'receivable'
     OR credit."creditsInvoiceId" IS NOT NULL OR credit."entryId" IS NULL
     OR credit."counterpartyId" IS NULL OR credit.status = 'void' OR credit.currency <> NEW.currency THEN
    RAISE EXCEPTION 'Refund requires a posted standalone customer credit' USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT coalesce(sum(allocation."amountMicros"), 0) INTO already_used
    FROM "FinancePaymentAllocation" allocation
    JOIN "FinancePayment" payment ON
      (allocation."workspaceId", allocation."projectId", allocation."paymentId") =
      (payment."workspaceId", payment."projectId", payment.id)
    WHERE (allocation."workspaceId", allocation."projectId", allocation."invoiceId") =
          (NEW."workspaceId", NEW."projectId", NEW."creditInvoiceId")
      AND payment."voidedAt" IS NULL;

    IF NEW.status <> 'prepared' OR NEW."amountMicros" > credit."totalMicros" - already_used THEN
      RAISE EXCEPTION 'Refund reservation exceeds the remaining customer credit' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW."workspaceId", NEW."projectId", NEW."creditInvoiceId", NEW.currency,
      NEW."amountMicros", NEW.reason, NEW."createdBy", NEW."createdAt") IS DISTINCT FROM
     (OLD.id, OLD."workspaceId", OLD."projectId", OLD."creditInvoiceId", OLD.currency,
      OLD."amountMicros", OLD.reason, OLD."createdBy", OLD."createdAt")
     OR NOT (
       (OLD.status = 'prepared' AND NEW.status IN ('approved', 'failed'))
       OR (OLD.status = 'approved' AND NEW.status IN ('unknown', 'failed', 'executed'))
       OR (OLD.status = 'unknown' AND NEW.status IN ('failed', 'executed'))
     ) THEN
    RAISE EXCEPTION 'Invalid refund state transition' USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'executed' AND NOT EXISTS (
    SELECT 1 FROM "FinancePayment" payment
    JOIN "FinancePaymentAllocation" allocation ON
      (allocation."workspaceId", allocation."projectId", allocation."paymentId") =
      (payment."workspaceId", payment."projectId", payment.id)
    WHERE (payment."workspaceId", payment."projectId", payment.id, payment."refundIntentId") =
          (NEW."workspaceId", NEW."projectId", NEW."paymentId", NEW.id)
      AND payment.direction = 'outgoing' AND payment."voidedAt" IS NULL
      AND payment."entryId" IS NOT NULL AND payment.currency = NEW.currency
      AND payment."counterpartyId" = credit."counterpartyId" AND payment.date >= credit."issueDate"
      AND payment.reference = NEW."externalReference"
      AND payment."amountMicros" = NEW."amountMicros"
      AND allocation."invoiceId" = NEW."creditInvoiceId" AND allocation."amountMicros" = NEW."amountMicros"
  ) THEN
    RAISE EXCEPTION 'Executed refund requires the exact recorded payment and allocation' USING ERRCODE = '23514';
  END IF;

  IF NEW.status <> 'executed' AND EXISTS (
    SELECT 1 FROM "FinancePayment" payment
    WHERE (payment."workspaceId", payment."projectId", payment."refundIntentId") =
          (NEW."workspaceId", NEW."projectId", NEW.id)
  ) THEN
    RAISE EXCEPTION 'A recorded refund payment requires an executed intent' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER finance_validate_refund_intent
  BEFORE INSERT OR UPDATE ON "FinanceRefundIntent"
  FOR EACH ROW EXECUTE FUNCTION finance_validate_refund_intent();

CREATE FUNCTION finance_require_refund_transition_event() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "FinanceRefundIntent"
    WHERE ("workspaceId", "projectId", id) = (NEW."workspaceId", NEW."projectId", NEW.id)
  ) AND NOT EXISTS (
    SELECT 1 FROM "FinanceRefundEvent"
    WHERE ("workspaceId", "projectId", "refundIntentId", status) =
          (NEW."workspaceId", NEW."projectId", NEW.id, NEW.status)
  ) THEN
    RAISE EXCEPTION 'Refund transition requires its retained event' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER finance_require_refund_transition_event
  AFTER INSERT OR UPDATE ON "FinanceRefundIntent" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION finance_require_refund_transition_event();

CREATE FUNCTION finance_validate_refund_event() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "FinanceRefundIntent" intent
    WHERE (intent."workspaceId", intent."projectId", intent.id, intent.status) =
          (NEW."workspaceId", NEW."projectId", NEW."refundIntentId", NEW.status)
      AND intent."paymentId" IS NOT DISTINCT FROM NEW."paymentId"
      AND intent."externalReference" IS NOT DISTINCT FROM NEW."externalReference"
  ) THEN
    RAISE EXCEPTION 'Refund event differs from its current transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER finance_validate_refund_event
  BEFORE INSERT ON "FinanceRefundEvent" FOR EACH ROW EXECUTE FUNCTION finance_validate_refund_event();

CREATE FUNCTION finance_guard_refund_payment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD."refundIntentId" IS NOT NULL OR NEW."refundIntentId" IS DISTINCT FROM OLD."refundIntentId" THEN
      RAISE EXCEPTION 'A managed refund payment keeps its original posting and identity' USING ERRCODE = '23514';
    END IF;
    IF NEW.reference IS NOT DISTINCT FROM OLD.reference
       AND NEW.direction IS NOT DISTINCT FROM OLD.direction THEN RETURN NEW; END IF;
  END IF;

  IF NEW."refundIntentId" IS NOT NULL OR (NEW.direction = 'outgoing' AND NEW.reference IS NOT NULL) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId"::text || ':' || NEW."projectId"::text, 0));
  END IF;
  IF NEW."refundIntentId" IS NOT NULL AND (
    NEW.direction <> 'outgoing' OR NEW.reference IS NULL OR NEW.reference <> btrim(NEW.reference)
    OR NEW.reference !~ '^[ -~]{1,200}$' OR EXISTS (
      SELECT 1 FROM "FinancePayment" prior
      WHERE (prior."workspaceId", prior."projectId") = (NEW."workspaceId", NEW."projectId")
        AND prior.direction = 'outgoing' AND prior.reference IS NOT NULL
        AND lower(btrim(prior.reference)) = lower(NEW.reference)
    )
  ) THEN
    RAISE EXCEPTION 'Refund needs a unique external execution reference' USING ERRCODE = '23514';
  END IF;
  IF NEW.direction = 'outgoing' AND NEW.reference IS NOT NULL AND EXISTS (
    SELECT 1 FROM "FinanceRefundIntent" confirmed
    WHERE (confirmed."workspaceId", confirmed."projectId") = (NEW."workspaceId", NEW."projectId")
      AND confirmed."externalReferenceKey" = lower(btrim(NEW.reference))
  ) THEN
    RAISE EXCEPTION 'Reference is already assigned to an executed refund' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER finance_guard_refund_payment
  BEFORE INSERT OR UPDATE ON "FinancePayment"
  FOR EACH ROW EXECUTE FUNCTION finance_guard_refund_payment();

CREATE FUNCTION finance_guard_refund_allocation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  payment "FinancePayment"%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' AND EXISTS (
    SELECT 1 FROM "FinancePayment" previous_payment
    WHERE (previous_payment."workspaceId", previous_payment."projectId", previous_payment.id) =
          (OLD."workspaceId", OLD."projectId", OLD."paymentId")
      AND previous_payment."refundIntentId" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'A managed refund allocation is immutable' USING ERRCODE = '23514';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId"::text || ':' || NEW."projectId"::text, 0));
  SELECT * INTO payment FROM "FinancePayment"
  WHERE ("workspaceId", "projectId", id) = (NEW."workspaceId", NEW."projectId", NEW."paymentId");

  IF payment."refundIntentId" IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM "FinanceRefundIntent" intent
      WHERE (intent."workspaceId", intent."projectId", intent.id, intent."creditInvoiceId") =
            (NEW."workspaceId", NEW."projectId", payment."refundIntentId", NEW."invoiceId")
        AND intent.status IN ('approved', 'unknown')
        AND intent.currency = payment.currency AND intent."amountMicros" = NEW."amountMicros"
        AND payment."amountMicros" = NEW."amountMicros"
    ) THEN
      RAISE EXCEPTION 'Refund allocation must match its approved customer credit and amount' USING ERRCODE = '23514';
    END IF;
  ELSIF EXISTS (
    SELECT 1 FROM "FinanceRefundIntent" held
    WHERE (held."workspaceId", held."projectId", held."creditInvoiceId") =
          (NEW."workspaceId", NEW."projectId", NEW."invoiceId")
      AND held.status IN ('prepared', 'approved', 'unknown')
  ) OR EXISTS (
    SELECT 1 FROM "SalesInvoiceCorrection" correction
    WHERE (correction."workspaceId", correction."projectId", correction."customerCreditInvoiceId") =
          (NEW."workspaceId", NEW."projectId", NEW."invoiceId")
  ) THEN
    RAISE EXCEPTION 'Use the authorized refund workflow to settle this customer credit' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER finance_guard_refund_allocation
  BEFORE INSERT OR UPDATE ON "FinancePaymentAllocation"
  FOR EACH ROW EXECUTE FUNCTION finance_guard_refund_allocation();

CREATE FUNCTION finance_require_refund_payment_completion() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW."refundIntentId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "FinanceRefundIntent" refund
    WHERE (refund."workspaceId", refund."projectId", refund.id, refund."paymentId") =
          (NEW."workspaceId", NEW."projectId", NEW."refundIntentId", NEW.id)
      AND refund.status = 'executed'
  ) THEN
    RAISE EXCEPTION 'A refund payment must complete its intent in the same transaction' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER finance_require_refund_payment_completion
  AFTER INSERT ON "FinancePayment" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION finance_require_refund_payment_completion();

CREATE FUNCTION finance_guard_refund_credit_void() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.status = 'void' AND OLD.status <> 'void' AND EXISTS (
    SELECT 1 FROM "FinanceRefundIntent" intent
    WHERE (intent."workspaceId", intent."projectId", intent."creditInvoiceId") =
          (OLD."workspaceId", OLD."projectId", OLD.id) AND intent.status <> 'failed'
  ) THEN
    RAISE EXCEPTION 'The customer credit retains a refund reservation or settlement' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER finance_guard_refund_credit_void
  BEFORE UPDATE OF status ON "FinanceInvoice"
  FOR EACH ROW EXECUTE FUNCTION finance_guard_refund_credit_void();

GRANT SELECT, INSERT ON "FinanceRefundIntent", "FinanceRefundEvent" TO orbit_app;
GRANT UPDATE (status, "paymentId", "externalReference", "externalReferenceKey", "updatedAt") ON "FinanceRefundIntent" TO orbit_app;

COMMIT;
