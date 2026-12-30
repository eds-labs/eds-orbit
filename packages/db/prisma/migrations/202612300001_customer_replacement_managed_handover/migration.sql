-- Managed outbound parcels are replaceable only after a recorded handover.
CREATE OR REPLACE FUNCTION logistics_limit_customer_replacement() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  inspected integer;
  approved bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."workspaceId"::text || ':' || NEW."projectId"::text, 0));

  SELECT inspected_line.quantity INTO inspected
  FROM "FinanceReturnCase" return_case
  JOIN "FinanceShipment" outbound ON
    (outbound."workspaceId", outbound."projectId", outbound.id) =
    (return_case."workspaceId", return_case."projectId", return_case."originShipmentId")
  JOIN "LogisticsReturnDispositionLine" inspected_line ON
    (inspected_line."workspaceId", inspected_line."projectId", inspected_line."returnCaseId") =
    (return_case."workspaceId", return_case."projectId", return_case.id)
  JOIN "LogisticsReturnLine" original ON
    (original."workspaceId", original."projectId", original."returnCaseId", original.id) =
    (inspected_line."workspaceId", inspected_line."projectId", inspected_line."returnCaseId", inspected_line."returnLineId")
  JOIN "FinanceDelivery" delivery ON
    (delivery."workspaceId", delivery."projectId", delivery.id) =
    (outbound."workspaceId", outbound."projectId", outbound."deliveryId")
  LEFT JOIN "SalesDeliverySource" delivery_source ON
    (delivery_source."workspaceId", delivery_source."projectId", delivery_source."deliveryId", delivery_source."orderId") =
    (delivery."workspaceId", delivery."projectId", delivery.id, NEW."originalOrderId")
  JOIN "FinanceSaleOrder" original_order ON
    (original_order."workspaceId", original_order."projectId", original_order.id) =
    (return_case."workspaceId", return_case."projectId", NEW."originalOrderId")
  JOIN "FinanceSaleOrder" replacement ON
    (replacement."workspaceId", replacement."projectId", replacement.id) =
    (return_case."workspaceId", return_case."projectId", NEW."replacementOrderId")
  JOIN "FinanceSaleLine" replacement_line ON
    (replacement_line."workspaceId", replacement_line."projectId", replacement_line."orderId", replacement_line.id) =
    (replacement."workspaceId", replacement."projectId", replacement.id, NEW."replacementOrderLineId")
  WHERE (return_case."workspaceId", return_case."projectId", return_case.id, inspected_line.id) =
        (NEW."workspaceId", NEW."projectId", NEW."returnCaseId", NEW."dispositionLineId")
    AND outbound."originShipmentId" IS NULL
    AND (
      outbound."bookingState" = 'booked'
      OR (
        outbound."bookingState" = 'managed_dispatched'
        AND outbound."cancellationState" = 'active'
        AND outbound."handedOverAt" IS NOT NULL
      )
    )
    AND delivery.id = NEW."originalDeliveryId"
    AND (delivery."orderId" = NEW."originalOrderId" OR delivery_source."orderId" IS NOT NULL)
    AND NEW."originalOrderRevision" =
      CASE WHEN delivery_source."orderId" IS NULL THEN coalesce(delivery."orderRevision", original_order."releaseVersion", 1)
           ELSE coalesce(delivery_source."orderRevision", original_order."releaseVersion", 1) END
    AND original."lineId" = NEW."originalOrderLineId"
    AND replacement."noChargeReplacement"
    AND replacement_line.quantity = NEW.quantity
    AND replacement_line."unitNet" ~ '^0+([.]0+)?$'
    AND replacement_line."taxBasisPoints" = 0;

  SELECT coalesce(sum(prior.quantity), 0) INTO approved
  FROM "LogisticsReturnReplacement" prior
  WHERE (prior."workspaceId", prior."projectId", prior."dispositionLineId") =
        (NEW."workspaceId", NEW."projectId", NEW."dispositionLineId");

  IF inspected IS NULL OR approved + NEW.quantity > inspected THEN
    RAISE EXCEPTION 'Replacement exceeds or differs from its inspected original position' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
