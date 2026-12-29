BEGIN;

ALTER TABLE "CommerceSyncState" ADD COLUMN "lifecycleIndexed" boolean NOT NULL DEFAULT false;

CREATE TABLE "CommerceLifecycleDirty" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "channelId" uuid NOT NULL,
  stream text NOT NULL,
  "resourceId" uuid NOT NULL,
  PRIMARY KEY ("workspaceId", "projectId", "channelId", stream, "resourceId"),
  FOREIGN KEY ("workspaceId", "projectId", "channelId")
    REFERENCES "CommerceChannel" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

ALTER TABLE "CommerceLifecycleDirty" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CommerceLifecycleDirty" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "CommerceLifecycleDirty" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
) WITH CHECK (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);

CREATE INDEX commerce_lifecycle_event_stream_head_idx
  ON "CommerceLifecycleEvent" ("workspaceId", "projectId", "channelId", kind, "objectRef", sequence DESC);
CREATE INDEX commerce_lifecycle_return_receipt_idx
  ON "CommerceInboxReceipt" USING gin ((result->'returnIds'))
  WHERE kind = 'lifecycle-return' AND state = 'applied';

-- Native writes only enqueue identities. The feed retains its domain projection rules.
CREATE FUNCTION commerce_dirty_lifecycle(w uuid, p uuid, ch uuid, s text, resource uuid)
RETURNS void LANGUAGE sql SET search_path = pg_catalog, public AS $$
  INSERT INTO public."CommerceLifecycleDirty" ("workspaceId", "projectId", "channelId", stream, "resourceId")
  SELECT w, p, ch, s, resource
  WHERE EXISTS (
    SELECT 1 FROM public."CommerceSyncState" st JOIN public."CommerceChannel" c
      ON (c."workspaceId", c."projectId", c.id) = (st."workspaceId", st."projectId", st."channelId")
    WHERE (st."workspaceId", st."projectId", st."channelId", st.stream) = (w, p, ch, s)
      AND st."lifecycleIndexed"
  )
  ON CONFLICT DO NOTHING
$$;

CREATE FUNCTION commerce_dirty_shipments(w uuid, p uuid, native_order uuid, delivery uuid)
RETURNS void LANGUAGE sql SET search_path = pg_catalog, public AS $$
  SELECT public.commerce_dirty_lifecycle(w, p, linked."channelId", 'lifecycle-shipments', linked.id)
  FROM public."CommerceOrderImport" linked
  WHERE (linked."workspaceId", linked."projectId") = (w, p)
    AND linked."orderId" IN (
      SELECT native_order WHERE native_order IS NOT NULL
      UNION
      SELECT d."orderId" FROM public."FinanceDelivery" d
        WHERE (d."workspaceId", d."projectId", d.id) = (w, p, delivery)
      UNION
      SELECT d."orderId" FROM public."SalesDeliverySource" d
        WHERE (d."workspaceId", d."projectId", d."deliveryId") = (w, p, delivery)
    )
$$;

CREATE FUNCTION commerce_dirty_lifecycle_source()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  row_data jsonb;
  rows_to_check jsonb[];
  w uuid;
  p uuid;
  ref uuid;
  delivery uuid;
  event record;
  source text := TG_ARGV[0];
BEGIN
  IF TG_OP = 'INSERT' THEN rows_to_check := ARRAY[to_jsonb(NEW)];
  ELSIF TG_OP = 'DELETE' THEN rows_to_check := ARRAY[to_jsonb(OLD)];
  ELSE
    IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NULL; END IF;
    rows_to_check := ARRAY[to_jsonb(OLD), to_jsonb(NEW)];
  END IF;

  FOR row_data IN SELECT DISTINCT unnest(rows_to_check) LOOP
    w := (row_data->>'workspaceId')::uuid;
    p := (row_data->>'projectId')::uuid;
    IF w IS DISTINCT FROM nullif(current_setting('app.workspace_id', true), '')::uuid
       OR p IS DISTINCT FROM nullif(current_setting('app.project_id', true), '')::uuid THEN
      CONTINUE;
    END IF;
    CASE source
      WHEN 'import' THEN
        PERFORM public.commerce_dirty_lifecycle(w, p, (row_data->>'channelId')::uuid, 'lifecycle-shipments', (row_data->>'id')::uuid);
      WHEN 'line-link' THEN
        SELECT ord."channelId" INTO ref FROM public."CommerceOrderImport" ord
        WHERE (ord."workspaceId", ord."projectId", ord.id) = (w, p, (row_data->>'importId')::uuid);
        IF FOUND THEN
          PERFORM public.commerce_dirty_lifecycle(w, p, ref, 'lifecycle-shipments', (row_data->>'importId')::uuid);
        END IF;
      WHEN 'native-order' THEN
        PERFORM public.commerce_dirty_shipments(w, p, (row_data->>'orderId')::uuid, NULL);
      WHEN 'delivery' THEN
        PERFORM public.commerce_dirty_shipments(w, p, (row_data->>'orderId')::uuid, (row_data->>'id')::uuid);
      WHEN 'shipment' THEN
        PERFORM public.commerce_dirty_shipments(w, p, NULL, (row_data->>'deliveryId')::uuid);
      WHEN 'tracking' THEN
        SELECT s."deliveryId" INTO delivery FROM public."FinanceShipment" s
        WHERE (s."workspaceId", s."projectId", s.id) = (w, p, (row_data->>'shipmentId')::uuid);
        IF FOUND THEN PERFORM public.commerce_dirty_shipments(w, p, NULL, delivery); END IF;
      WHEN 'event' THEN
        IF row_data->>'kind' <> 'method' THEN
          PERFORM public.commerce_dirty_lifecycle(w, p, (row_data->>'channelId')::uuid,
            'lifecycle-' || (row_data->>'kind') || 's', (row_data->>'objectRef')::uuid);
        END IF;
      WHEN 'receipt' THEN
        IF row_data->>'kind' IN ('lifecycle-payment', 'lifecycle-fee', 'lifecycle-refund', 'lifecycle-cancellation', 'lifecycle-return') THEN
          SELECT e."channelId", e."objectRef", e.kind INTO event
          FROM public."CommerceLifecycleEvent" e
          WHERE (e."workspaceId", e."projectId", e."receiptId") = (w, p, (row_data->>'id')::uuid);
          IF FOUND THEN
            PERFORM public.commerce_dirty_lifecycle(w, p, event."channelId", 'lifecycle-' || event.kind || 's', event."objectRef");
          END IF;
        END IF;
      WHEN 'money' THEN
        FOR event IN
          SELECT e."channelId", e."objectRef", e.kind
          FROM public."CommerceLifecycleEffect" f
          JOIN public."CommerceLifecycleEvent" e ON
            (e."workspaceId", e."projectId", e."channelId", e."receiptId") =
            (f."workspaceId", f."projectId", f."channelId", f."receiptId")
          WHERE (f."workspaceId", f."projectId", f."nativeRef") = (w, p, (row_data->>'id')::uuid)
            AND f.kind IN ('payment', 'fee', 'refund')
        LOOP
          PERFORM public.commerce_dirty_lifecycle(w, p, event."channelId", 'lifecycle-' || event.kind || 's', event."objectRef");
        END LOOP;
      WHEN 'return' THEN
        FOR event IN
          SELECT e."channelId", e."objectRef"
          FROM public."CommerceInboxReceipt" r
          JOIN public."CommerceLifecycleEvent" e ON
            (e."workspaceId", e."projectId", e."channelId", e."receiptId") =
            (r."workspaceId", r."projectId", r."channelId", r.id)
          WHERE (r."workspaceId", r."projectId") = (w, p)
            AND r.kind = 'lifecycle-return' AND r.state = 'applied'
            AND (r.result->'returnIds') ? coalesce(row_data->>'returnCaseId', row_data->>'id')
        LOOP
          PERFORM public.commerce_dirty_lifecycle(w, p, event."channelId", 'lifecycle-returns', event."objectRef");
        END LOOP;
    END CASE;
  END LOOP;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION commerce_dirty_lifecycle(uuid, uuid, uuid, text, uuid),
  commerce_dirty_shipments(uuid, uuid, uuid, uuid), commerce_dirty_lifecycle_source() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION commerce_dirty_lifecycle(uuid, uuid, uuid, text, uuid),
  commerce_dirty_shipments(uuid, uuid, uuid, uuid), commerce_dirty_lifecycle_source() TO orbit_app;
GRANT SELECT, INSERT, DELETE ON "CommerceLifecycleDirty" TO orbit_app;

CREATE TRIGGER commerce_lifecycle_import_dirty AFTER INSERT OR UPDATE OF "orderId" OR DELETE ON "CommerceOrderImport"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('import');
CREATE TRIGGER commerce_lifecycle_line_link_dirty AFTER INSERT OR UPDATE OR DELETE ON "CommerceOrderLineLink"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('line-link');
CREATE TRIGGER commerce_lifecycle_sale_line_dirty AFTER INSERT OR UPDATE OF quantity, canceled, "sourceDraftLineId", "itemId", "setVersionId" OR DELETE ON "FinanceSaleLine"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('native-order');
CREATE TRIGGER commerce_lifecycle_source_dirty AFTER INSERT OR DELETE ON "SalesDeliverySource"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('native-order');
CREATE TRIGGER commerce_lifecycle_delivery_dirty AFTER INSERT OR UPDATE OF "orderId" OR DELETE ON "FinanceDelivery"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('delivery');
CREATE TRIGGER commerce_lifecycle_shipment_dirty AFTER INSERT OR UPDATE OF "deliveryId", "originShipmentId", lines, carrier, "externalKey", "bookingState", status, "cancellationState", "handedOverAt", "trackingNumber" OR DELETE ON "FinanceShipment"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('shipment');
CREATE TRIGGER commerce_lifecycle_tracking_dirty AFTER INSERT OR UPDATE OF "transportVerified", state, "occurredAt", notified OR DELETE ON "FinanceTrackingEvent"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('tracking');
CREATE TRIGGER commerce_lifecycle_readiness_dirty AFTER INSERT OR UPDATE OF ready OR DELETE ON "ErpWorkflowReadiness"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('native-order');
CREATE TRIGGER commerce_lifecycle_event_dirty AFTER INSERT OR DELETE ON "CommerceLifecycleEvent"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('event');
CREATE TRIGGER commerce_lifecycle_receipt_dirty AFTER UPDATE OF state, revision, result, "errorCode" ON "CommerceInboxReceipt"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('receipt');
CREATE TRIGGER commerce_lifecycle_payment_dirty AFTER UPDATE OF "voidedAt" OR DELETE ON "FinancePayment"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('money');
CREATE TRIGGER commerce_lifecycle_advance_dirty AFTER DELETE ON "FinanceAdvanceReceipt"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('money');
CREATE TRIGGER commerce_lifecycle_fee_dirty AFTER UPDATE OF "reversedById" OR DELETE ON "FinanceJournalEntry"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('money');
CREATE TRIGGER commerce_lifecycle_return_dirty AFTER UPDATE OF state, "receivedAt" OR DELETE ON "FinanceReturnCase"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('return');
CREATE TRIGGER commerce_lifecycle_return_receipt_dirty AFTER INSERT OR UPDATE OF quantity OR DELETE ON "LogisticsReturnReceiptLine"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('return');
CREATE TRIGGER commerce_lifecycle_return_disposition_dirty AFTER INSERT OR UPDATE OF quantity OR DELETE ON "LogisticsReturnDispositionLine"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('return');
CREATE TRIGGER commerce_lifecycle_return_replacement_dirty AFTER INSERT OR DELETE ON "LogisticsReturnReplacement"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_lifecycle_source('return');

COMMIT;
