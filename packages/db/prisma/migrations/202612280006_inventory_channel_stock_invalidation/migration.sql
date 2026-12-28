BEGIN;

CREATE FUNCTION commerce_touch_stock_listing(workspace uuid, project uuid, channel uuid, listing uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE head integer;
BEGIN
  INSERT INTO public."CommerceSyncState" ("workspaceId", "projectId", "channelId", stream, "sourceRevision")
    VALUES (workspace, project, channel, 'stock', 1)
    ON CONFLICT ("workspaceId", "projectId", "channelId", stream)
    DO UPDATE SET "sourceRevision" = "CommerceSyncState"."sourceRevision" + 1
    RETURNING "sourceRevision" INTO head;
  INSERT INTO public."CommerceChannelChange" (id, "workspaceId", "projectId", "channelId", stream, revision, operation, payload)
    VALUES (gen_random_uuid(), workspace, project, channel, 'stock', head, 'upsert',
      jsonb_build_object('kind', 'stock', 'resourceId', listing));
END $$;
REVOKE ALL ON FUNCTION commerce_touch_stock_listing(uuid, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION commerce_touch_stock_listing(uuid, uuid, uuid, uuid) TO orbit_app;

CREATE FUNCTION inventory_touch_bound_stock(workspace uuid, project uuid, item uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE affected record;
BEGIN
  FOR affected IN
    SELECT DISTINCT a."channelId", a."listingId"
    FROM public."InventoryChannelAllocationLine" line
    JOIN public."InventoryChannelAllocation" a ON (a."workspaceId", a."projectId", a.id)
      = (line."workspaceId", line."projectId", line."allocationId")
    WHERE (line."workspaceId", line."projectId", line."itemId") = (workspace, project, item)
      AND line."releasedQuantity" < line.quantity
    ORDER BY a."channelId", a."listingId"
  LOOP
    PERFORM public.commerce_touch_stock_listing(workspace, project, affected."channelId", affected."listingId");
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION inventory_touch_bound_stock(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inventory_touch_bound_stock(uuid, uuid, uuid) TO orbit_app;

CREATE FUNCTION inventory_touch_stock_position_change() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.inventory_touch_bound_stock(NEW."workspaceId", NEW."projectId", NEW.id);
  RETURN NULL;
END $$;
CREATE TRIGGER inventory_touch_stock_position_change
AFTER UPDATE OF "onHand", reserved, blocked, "stockLocationId" ON "FinanceStockItem"
FOR EACH ROW WHEN ((OLD."onHand", OLD.reserved, OLD.blocked, OLD."stockLocationId")
  IS DISTINCT FROM (NEW."onHand", NEW.reserved, NEW.blocked, NEW."stockLocationId"))
EXECUTE FUNCTION inventory_touch_stock_position_change();

CREATE FUNCTION inventory_touch_count_finding_change() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.inventory_touch_bound_stock(NEW."workspaceId", NEW."projectId", NEW."itemId");
  RETURN NULL;
END $$;
CREATE TRIGGER inventory_touch_count_finding_change
AFTER INSERT OR UPDATE OF "resolvedAt" ON "InventoryCountConflict"
FOR EACH ROW EXECUTE FUNCTION inventory_touch_count_finding_change();

CREATE FUNCTION commerce_touch_stock_listing_change() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."InventoryChannelAllocation" a
    WHERE (a."workspaceId", a."projectId", a."channelId", a."listingId")
      = (NEW."workspaceId", NEW."projectId", NEW."channelId", NEW.id)) THEN
    PERFORM public.commerce_touch_stock_listing(NEW."workspaceId", NEW."projectId", NEW."channelId", NEW.id);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER commerce_touch_stock_listing_change
AFTER UPDATE OF status, "desiredState", "externalListingId" ON "CommerceListing"
FOR EACH ROW WHEN ((OLD.status, OLD."desiredState", OLD."externalListingId")
  IS DISTINCT FROM (NEW.status, NEW."desiredState", NEW."externalListingId"))
EXECUTE FUNCTION commerce_touch_stock_listing_change();

COMMIT;
