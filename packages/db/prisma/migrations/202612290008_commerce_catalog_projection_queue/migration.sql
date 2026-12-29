BEGIN;

ALTER TABLE "CommerceSyncState" ADD COLUMN "catalogCheckedAt" timestamptz(3), ADD COLUMN "catalogContextHash" char(64);
CREATE TABLE "CommerceCatalogDirty" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "channelId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  PRIMARY KEY ("workspaceId", "projectId", "channelId", "articleId"),
  FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel" ("workspaceId", "projectId", id) ON DELETE CASCADE
);
ALTER TABLE "CommerceCatalogDirty" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CommerceCatalogDirty" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "CommerceCatalogDirty" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
) WITH CHECK (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);

CREATE INDEX commerce_catalog_listing_article_projection_idx
  ON "CommerceCatalogProjection" ("workspaceId", "projectId", "channelId", ((payload#>>'{data,articleId}')))
  WHERE kind = 'listing';
CREATE INDEX commerce_country_rule_starts_idx ON "InventoryCountryRuleRevision" ("workspaceId", "projectId", "startAt")
  WHERE "startAt" IS NOT NULL AND NOT deleted;
CREATE INDEX commerce_country_rule_ends_idx ON "InventoryCountryRuleRevision" ("workspaceId", "projectId", "endAt")
  WHERE "endAt" IS NOT NULL AND NOT deleted;
CREATE INDEX commerce_recall_time_idx ON "InventoryRecallRevision" ("workspaceId", "projectId", "effectiveAt")
  WHERE hold;
CREATE INDEX commerce_price_target_channel_id_idx
  ON "CommercePriceTarget" ("workspaceId", "projectId", "channelId", id) WHERE NOT withdrawn;

CREATE FUNCTION commerce_dirty_catalog_article(w uuid, p uuid, ch uuid, article uuid)
RETURNS void LANGUAGE sql SET search_path = pg_catalog, public AS $$
  INSERT INTO public."CommerceCatalogDirty" ("workspaceId", "projectId", "channelId", "articleId")
  SELECT w, p, c.id, article
  FROM public."CommerceSyncState" s
  JOIN public."CommerceChannel" c ON (c."workspaceId", c."projectId", c.id) = (s."workspaceId", s."projectId", s."channelId")
  WHERE (s."workspaceId", s."projectId", s.stream) = (w, p, 'article-listing')
    AND s."catalogCheckedAt" IS NOT NULL
    AND ((ch IS NOT NULL AND c.id = ch) OR (ch IS NULL AND (
      EXISTS (
        SELECT 1 FROM public."CommerceCatalogProjection" projection
        WHERE (projection."workspaceId", projection."projectId", projection."channelId", projection.kind, projection."resourceId")
          = (w, p, c.id, 'article', article)
      )
      OR EXISTS (
        SELECT 1 FROM public."CommerceArticleAssignment" a
        WHERE (a."workspaceId", a."projectId", a."channelId") = (w, p, c.id)
          AND a.status = 'active' AND (
            (a."subjectKind", a."subjectId") = ('article', article) OR
            (a."subjectKind" = 'variant-group' AND EXISTS (
              SELECT 1 FROM public."InventoryVariant" v
              WHERE (v."workspaceId", v."projectId", v."articleId", v."groupId") = (w, p, article, a."subjectId")
            ))
          )
      )
    )))
  ON CONFLICT DO NOTHING
$$;

CREATE FUNCTION commerce_dirty_catalog_source()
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
    IF w IS DISTINCT FROM nullif(current_setting('app.workspace_id', true), '')::uuid
       OR p IS DISTINCT FROM nullif(current_setting('app.project_id', true), '')::uuid THEN CONTINUE; END IF;
    ch := (row_data->>'channelId')::uuid;
    CASE source
      WHEN 'article' THEN
        PERFORM public.commerce_dirty_catalog_article(w, p, NULL, (row_data->>'id')::uuid);
      WHEN 'group' THEN
        PERFORM public.commerce_dirty_catalog_article(w, p, NULL, v."articleId")
        FROM public."InventoryVariant" v WHERE (v."workspaceId", v."projectId", v."groupId") = (w, p, (row_data->>'id')::uuid);
      WHEN 'assignment' THEN
        IF row_data->>'subjectKind' = 'article' THEN
          PERFORM public.commerce_dirty_catalog_article(w, p, ch, (row_data->>'subjectId')::uuid);
        ELSE
          PERFORM public.commerce_dirty_catalog_article(w, p, ch, v."articleId")
          FROM public."InventoryVariant" v WHERE (v."workspaceId", v."projectId", v."groupId") = (w, p, (row_data->>'subjectId')::uuid);
        END IF;
      WHEN 'recall' THEN
        PERFORM public.commerce_dirty_catalog_article(w, p, NULL, coverage."articleId")
        FROM public."InventoryRecallRevision" recall
        JOIN public."InventoryRecallArticle" coverage ON (coverage."workspaceId", coverage."projectId", coverage."revisionId")
          = (recall."workspaceId", recall."projectId", recall.id)
        WHERE (recall."workspaceId", recall."projectId", recall."recallId") = (w, p, (row_data->>'recallId')::uuid);
      ELSE
        PERFORM public.commerce_dirty_catalog_article(w, p, ch, (row_data->>'articleId')::uuid);
    END CASE;
  END LOOP;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION commerce_dirty_catalog_article(uuid, uuid, uuid, uuid), commerce_dirty_catalog_source() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION commerce_dirty_catalog_article(uuid, uuid, uuid, uuid), commerce_dirty_catalog_source() TO orbit_app;
GRANT SELECT, INSERT, DELETE ON "CommerceCatalogDirty" TO orbit_app;

CREATE TRIGGER commerce_catalog_article_dirty AFTER INSERT OR UPDATE OF version, sku, name, "baseUnitCode", "articleType", lifecycle, "salesEnabled", "stockMode", "purchasingEnabled" OR DELETE ON "InventoryArticle"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_catalog_source('article');
CREATE TRIGGER commerce_catalog_variant_dirty AFTER INSERT OR UPDATE OF "articleId", "groupId" OR DELETE ON "InventoryVariant"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_catalog_source('related');
CREATE TRIGGER commerce_catalog_group_dirty AFTER UPDATE OF active, version OR DELETE ON "InventoryVariantGroup"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_catalog_source('group');
CREATE TRIGGER commerce_catalog_assignment_dirty AFTER INSERT OR UPDATE OR DELETE ON "CommerceArticleAssignment"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_catalog_source('assignment');
CREATE TRIGGER commerce_catalog_listing_dirty AFTER INSERT OR UPDATE OR DELETE ON "CommerceListing"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_catalog_source('related');
CREATE TRIGGER commerce_catalog_country_dirty AFTER INSERT OR UPDATE OR DELETE ON "InventoryCountryRuleRevision"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_catalog_source('related');
CREATE TRIGGER commerce_catalog_recall_revision_dirty AFTER INSERT OR UPDATE OR DELETE ON "InventoryRecallRevision"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_catalog_source('recall');
CREATE TRIGGER commerce_catalog_recall_article_dirty AFTER INSERT OR UPDATE OR DELETE ON "InventoryRecallArticle"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_catalog_source('related');

COMMIT;
