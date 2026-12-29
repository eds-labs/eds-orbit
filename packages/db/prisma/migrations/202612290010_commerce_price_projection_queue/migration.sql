BEGIN;

ALTER TABLE "CommerceSyncState" ADD COLUMN "priceCatalogRevision" integer,
  ADD COLUMN "priceContextHash" char(64), ADD COLUMN "priceCheckedDay" date,
  ADD COLUMN "priceDirtyAll" boolean NOT NULL DEFAULT false;

CREATE TABLE "CommercePriceDirty" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "channelId" uuid NOT NULL,
  "targetId" uuid NOT NULL,
  PRIMARY KEY ("workspaceId", "projectId", "channelId", "targetId"),
  FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel" ("workspaceId", "projectId", id) ON DELETE CASCADE
);
ALTER TABLE "CommercePriceDirty" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CommercePriceDirty" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "CommercePriceDirty" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
) WITH CHECK (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);
CREATE INDEX commerce_price_channel_due_idx ON "CommercePriceTarget" ("workspaceId", "projectId", "channelId", "nextChangeOn", id)
  WHERE NOT withdrawn AND "nextChangeOn" IS NOT NULL;

CREATE FUNCTION commerce_dirty_price_source()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  row_data jsonb;
  rows_to_check jsonb[];
  w uuid;
  p uuid;
  ch uuid;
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
    ch := (row_data->>'channelId')::uuid;
    IF w IS DISTINCT FROM nullif(current_setting('app.workspace_id', true), '')::uuid
       OR p IS DISTINCT FROM nullif(current_setting('app.project_id', true), '')::uuid THEN CONTINUE; END IF;
    IF source = 'target' THEN
      INSERT INTO public."CommercePriceDirty" ("workspaceId", "projectId", "channelId", "targetId")
      SELECT w, p, ch, (row_data->>'id')::uuid
      WHERE EXISTS (SELECT 1 FROM public."CommerceSyncState" state JOIN public."CommerceChannel" c
        ON (c."workspaceId", c."projectId", c.id) = (state."workspaceId", state."projectId", state."channelId")
        WHERE (state."workspaceId", state."projectId", state."channelId", state.stream) = (w, p, ch, 'price')
          AND state."priceCheckedDay" IS NOT NULL)
      ON CONFLICT DO NOTHING;
    ELSIF source IN ('listing', 'article', 'article-unit', 'variant', 'group', 'profile') THEN
      INSERT INTO public."CommercePriceDirty" ("workspaceId", "projectId", "channelId", "targetId")
      SELECT w, p, target."channelId", target.id FROM public."CommercePriceTarget" target
      JOIN public."CommerceSyncState" state ON
        (state."workspaceId", state."projectId", state."channelId", state.stream) = (w, p, target."channelId", 'price')
      JOIN public."CommerceListing" listing ON (listing."workspaceId", listing."projectId", listing."channelId", listing.id) =
        (target."workspaceId", target."projectId", target."channelId", target."listingId")
      WHERE (target."workspaceId", target."projectId") = (w, p) AND (ch IS NULL OR target."channelId" = ch)
        AND state."priceCheckedDay" IS NOT NULL AND NOT target.withdrawn
        AND CASE source
          WHEN 'listing' THEN listing.id = (row_data->>'id')::uuid
          WHEN 'article' THEN listing."articleId" = (row_data->>'id')::uuid
          WHEN 'article-unit' THEN listing."articleId" = (row_data->>'articleId')::uuid
          WHEN 'variant' THEN listing."articleId" = (row_data->>'articleId')::uuid
          WHEN 'group' THEN EXISTS (SELECT 1 FROM public."InventoryVariant" v
            WHERE (v."workspaceId", v."projectId", v."articleId", v."groupId") = (w, p, listing."articleId", (row_data->>'id')::uuid))
          WHEN 'profile' THEN target."profileId" = (row_data->>'id')::uuid
        END
      ON CONFLICT DO NOTHING;
    ELSE
      UPDATE public."CommerceSyncState" SET "priceDirtyAll" = true
      WHERE ("workspaceId", "projectId", stream) = (w, p, 'price') AND (ch IS NULL OR "channelId" = ch)
        AND "priceCheckedDay" IS NOT NULL AND NOT "priceDirtyAll";
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION commerce_dirty_price_source() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION commerce_dirty_price_source() TO orbit_app;
GRANT SELECT, INSERT, DELETE ON "CommercePriceDirty" TO orbit_app;

CREATE TRIGGER commerce_price_target_dirty AFTER INSERT OR UPDATE OF "releaseVersion", withdrawn OR DELETE ON "CommercePriceTarget"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_price_source('target');
CREATE TRIGGER commerce_price_profile_dirty AFTER UPDATE OR DELETE ON "CommercePriceProfile"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_price_source('profile');
CREATE TRIGGER commerce_price_listing_dirty AFTER UPDATE OF status, "desiredState", "articleId", "contentVersion" OR DELETE ON "CommerceListing"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_price_source('listing');
CREATE TRIGGER commerce_price_article_dirty AFTER UPDATE OF "baseUnitCode", unit, "taxClassId", lifecycle, "salesEnabled", "articleType" OR DELETE ON "InventoryArticle"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_price_source('article');
CREATE TRIGGER commerce_price_article_unit_dirty AFTER INSERT OR UPDATE OR DELETE ON "InventoryArticleUnit"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_price_source('article-unit');
CREATE TRIGGER commerce_price_unit_dirty AFTER INSERT OR UPDATE OR DELETE ON "InventoryUnit"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_price_source('project');
CREATE TRIGGER commerce_price_group_dirty AFTER UPDATE OF active, "baseUnitCode" OR DELETE ON "InventoryVariantGroup"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_price_source('group');
CREATE TRIGGER commerce_price_variant_dirty AFTER INSERT OR UPDATE OR DELETE ON "InventoryVariant"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_price_source('variant');
CREATE TRIGGER commerce_price_content_policy_dirty AFTER INSERT OR UPDATE OR DELETE ON "CommerceContentPolicy"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_price_source('channel');
CREATE TRIGGER commerce_price_list_dirty AFTER INSERT OR UPDATE OR DELETE ON "SalesPriceList"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_price_source('project');
CREATE TRIGGER commerce_price_list_revision_dirty AFTER INSERT OR UPDATE OR DELETE ON "SalesPriceListRevision"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_price_source('project');
CREATE TRIGGER commerce_price_tax_class_dirty AFTER INSERT OR UPDATE OR DELETE ON "ErpTaxClass"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_price_source('project');
CREATE TRIGGER commerce_price_tax_rate_dirty AFTER INSERT OR UPDATE OR DELETE ON "ErpTaxClassRate"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_price_source('project');
CREATE TRIGGER commerce_price_issuer_dirty AFTER INSERT OR UPDATE OR DELETE ON "FinanceIssuerRelease"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_price_source('project');

COMMIT;
