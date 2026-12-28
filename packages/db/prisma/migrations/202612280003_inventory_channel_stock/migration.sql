BEGIN;

CREATE TABLE "InventoryChannelAllocation" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "channelId" uuid NOT NULL,
  "listingId" uuid NOT NULL,
  "warehouseId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "requestRef" varchar(160) NOT NULL,
  "requestHash" char(64) NOT NULL,
  "unitCode" text NOT NULL,
  "bundleVersionId" uuid,
  quantity integer NOT NULL CHECK (quantity > 0),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT inventory_channel_allocation_scope_key UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT inventory_channel_allocation_request_key UNIQUE ("workspaceId", "projectId", "channelId", "requestRef"),
  FOREIGN KEY ("workspaceId", "projectId", "channelId", "listingId")
    REFERENCES "CommerceListing" ("workspaceId", "projectId", "channelId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "warehouseId")
    REFERENCES "InventoryWarehouse" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "bundleVersionId", "articleId")
    REFERENCES "InventorySetVersion" ("workspaceId", "projectId", id, "articleId") DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE
);
CREATE INDEX inventory_channel_allocation_listing_idx
  ON "InventoryChannelAllocation" ("workspaceId", "projectId", "channelId", "listingId");

CREATE TABLE "InventoryChannelAllocationLine" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "allocationId" uuid NOT NULL,
  "itemId" uuid NOT NULL,
  "traceId" uuid,
  quantity integer NOT NULL CHECK (quantity > 0),
  "releasedQuantity" integer NOT NULL DEFAULT 0 CHECK ("releasedQuantity" >= 0 AND "releasedQuantity" <= quantity),
  FOREIGN KEY ("workspaceId", "projectId", "allocationId")
    REFERENCES "InventoryChannelAllocation" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "itemId")
    REFERENCES "FinanceStockItem" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "itemId", "traceId")
    REFERENCES "InventoryStockTrace" ("workspaceId", "projectId", "itemId", id) DEFERRABLE INITIALLY DEFERRED
);
CREATE UNIQUE INDEX inventory_channel_allocation_line_identity
  ON "InventoryChannelAllocationLine" ("workspaceId", "projectId", "allocationId", "itemId", "traceId") NULLS NOT DISTINCT;
CREATE INDEX inventory_channel_allocation_line_active_idx ON "InventoryChannelAllocationLine"
  ("workspaceId", "projectId", "itemId", "traceId") WHERE "releasedQuantity" < quantity;

CREATE TABLE "InventoryCountConflict" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "sessionId" uuid NOT NULL,
  "itemId" uuid NOT NULL,
  "traceId" uuid,
  round integer NOT NULL CHECK (round > 0),
  "positionVersion" integer NOT NULL CHECK ("positionVersion" > 0),
  "observedQuantity" integer NOT NULL CHECK ("observedQuantity" >= 0),
  "minimumQuantity" integer NOT NULL CHECK ("minimumQuantity" > "observedQuantity"),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "resolvedAt" timestamptz(3),
  FOREIGN KEY ("workspaceId", "projectId", "sessionId")
    REFERENCES "InventoryCountSession" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "itemId")
    REFERENCES "FinanceStockItem" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "itemId", "traceId")
    REFERENCES "InventoryStockTrace" ("workspaceId", "projectId", "itemId", id) DEFERRABLE INITIALLY DEFERRED
);
CREATE UNIQUE INDEX inventory_count_conflict_finding_key
  ON "InventoryCountConflict" ("workspaceId", "projectId", "sessionId", round, "itemId", "traceId") NULLS NOT DISTINCT;
CREATE INDEX inventory_count_conflict_open_idx
  ON "InventoryCountConflict" ("workspaceId", "projectId", "itemId") WHERE "resolvedAt" IS NULL;

DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['InventoryChannelAllocation', 'InventoryChannelAllocationLine', 'InventoryCountConflict'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', target);
    EXECUTE format($policy$
      CREATE POLICY project_scope ON %I USING (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      ) WITH CHECK (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      )
    $policy$, target);
  END LOOP;
END $$;

CREATE FUNCTION inventory_channel_bound(workspace uuid, project uuid, item uuid, trace uuid DEFAULT NULL)
RETURNS bigint LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(sum(quantity - "releasedQuantity"), 0)
  FROM public."InventoryChannelAllocationLine" line
  WHERE (line."workspaceId", line."projectId", line."itemId") = (workspace, project, item)
    AND line."releasedQuantity" < line.quantity AND (trace IS NULL OR line."traceId" = trace);
$$;

CREATE FUNCTION inventory_count_blocks_stock(workspace uuid, project uuid, item uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM public."InventoryCountConflict" conflict
    WHERE (conflict."workspaceId", conflict."projectId", conflict."itemId") = (workspace, project, item)
      AND conflict."resolvedAt" IS NULL);
$$;

CREATE OR REPLACE FUNCTION inventory_trace_available(workspace uuid, project uuid, item uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN a."trackingMode" = 'none' THEN NULL
    ELSE coalesce((
      SELECT sum(greatest(0, t."onHand" - t.reserved -
        public.inventory_channel_bound(t."workspaceId", t."projectId", t."itemId", t.id)))::integer
      FROM public."InventoryStockTrace" t
      LEFT JOIN public."InventoryStockLot" lot
        ON (lot."workspaceId", lot."projectId", lot."articleId", lot.id)
         = (t."workspaceId", t."projectId", t."articleId", t."lotId")
      WHERE (t."workspaceId", t."projectId", t."itemId") = (workspace, project, item)
        AND (lot."expiresOn" >= (CURRENT_TIMESTAMP AT TIME ZONE p.timezone)::date
          OR (lot."expiresOn" IS NULL AND NOT a."trackingExpiryRequired"))
    ), 0) END
  FROM public."FinanceStockItem" i
  JOIN public."InventoryArticle" a
    ON (a."workspaceId", a."projectId", a.id) = (i."workspaceId", i."projectId", i."articleId")
  JOIN public."Project" p ON (p."workspaceId", p.id) = (i."workspaceId", i."projectId")
  WHERE (i."workspaceId", i."projectId", i.id) = (workspace, project, item);
$$;

CREATE FUNCTION inventory_stock_free(workspace uuid, project uuid, item uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN public.inventory_count_blocks_stock(workspace, project, item) OR EXISTS (
    SELECT 1 FROM public."InventoryStockTrace" trace
    WHERE (trace."workspaceId", trace."projectId", trace."itemId") = (workspace, project, item)
      AND public.inventory_channel_bound(workspace, project, item, trace.id) > trace."onHand" - trace.reserved
  ) THEN 0 ELSE greatest(0, least(
    s."onHand"::bigint - s.reserved - s.blocked - public.inventory_channel_bound(workspace, project, item),
    coalesce(public.inventory_trace_available(workspace, project, item), s."onHand")
  ))::integer END
  FROM public."FinanceStockItem" s
  WHERE (s."workspaceId", s."projectId", s.id) = (workspace, project, item);
$$;

CREATE OR REPLACE FUNCTION inventory_set_stock(workspace uuid, project uuid, recipe uuid, warehouse text)
RETURNS TABLE("articleId" uuid, "itemId" uuid, "onHand" int, reserved int, available int, "possibleSets" int)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT c."articleId", position.id, COALESCE(position."onHand", 0), COALESCE(position.reserved, 0),
    COALESCE(position.available, 0), COALESCE(position.available, 0) / c."quantityPerSet"
  FROM public."InventorySetComponent" c
  JOIN public."InventoryArticle" a
    ON (a."workspaceId", a."projectId", a.id) = (c."workspaceId", c."projectId", c."articleId")
  LEFT JOIN LATERAL (
    SELECT min(s.id::text)::uuid AS id, max(s."onHand") AS "onHand", max(s.reserved) AS reserved,
      max(CASE WHEN place.active AND depot.active AND place."salesEnabled" AND place."reservationEnabled"
                    AND place.zone IS DISTINCT FROM 'quarantine'
               THEN public.inventory_stock_free(s."workspaceId", s."projectId", s.id)
               ELSE 0 END) AS available
    FROM public."FinanceStockItem" s
    LEFT JOIN public."InventoryStockLocation" place
      ON (place."workspaceId", place."projectId", place.id) = (s."workspaceId", s."projectId", s."stockLocationId")
    LEFT JOIN public."InventoryWarehouse" depot
      ON (depot."workspaceId", depot."projectId", depot.id) = (place."workspaceId", place."projectId", place."warehouseId")
    WHERE (s."workspaceId", s."projectId", s."articleId", s.location) =
        (c."workspaceId", c."projectId", c."articleId", warehouse)
      AND a."stockMode" = 'tracked' AND a."articleType" IN ('stock','packaging')
      AND a.lifecycle IN ('active','discontinued')
    HAVING count(*) = 1
  ) position ON true
  WHERE c."workspaceId" = workspace AND c."projectId" = project AND c."versionId" = recipe
  ORDER BY c."sortOrder";
$$;

GRANT SELECT, INSERT ON "InventoryChannelAllocation", "InventoryChannelAllocationLine", "InventoryCountConflict" TO orbit_app;
GRANT UPDATE ("resolvedAt") ON "InventoryCountConflict" TO orbit_app;

COMMIT;
