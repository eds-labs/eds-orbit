BEGIN;

ALTER TABLE "CommerceSyncState"
  ADD COLUMN "contentCatalogRevision" integer,
  ADD COLUMN "contentContextHash" char(64),
  ADD COLUMN "contentDay" date,
  ADD COLUMN "contentMediaDirty" boolean NOT NULL DEFAULT false,
  ADD COLUMN "contentTaxonomyDirty" boolean NOT NULL DEFAULT false;

CREATE INDEX commerce_listing_approved_content_idx
  ON "CommerceListing" ("workspaceId", "projectId", "channelId", id)
  WHERE "contentVersion" IS NOT NULL AND "desiredState" = 'published';

CREATE FUNCTION commerce_dirty_content_source()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  row_data jsonb;
  rows_to_check jsonb[];
  w uuid;
  p uuid;
  ch uuid;
  dependency text := TG_ARGV[0];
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
    IF dependency = 'file' AND row_data->>'moduleId' <> 'inventory' THEN CONTINUE; END IF;

    UPDATE public."CommerceSyncState" SET
      "contentMediaDirty" = "contentMediaDirty" OR dependency <> 'taxonomy',
      "contentTaxonomyDirty" = "contentTaxonomyDirty" OR dependency = 'taxonomy'
    WHERE ("workspaceId", "projectId", stream) = (w, p, 'content')
      AND (ch IS NULL OR "channelId" = ch)
      AND "contentCatalogRevision" IS NOT NULL
      AND ((dependency = 'taxonomy' AND NOT "contentTaxonomyDirty")
        OR (dependency <> 'taxonomy' AND NOT "contentMediaDirty"));
  END LOOP;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION commerce_dirty_content_source() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION commerce_dirty_content_source() TO orbit_app;

CREATE TRIGGER commerce_content_taxonomy_report_dirty AFTER INSERT OR UPDATE OF status OR DELETE ON "CommerceTaxonomyReport"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_content_source('taxonomy');
CREATE TRIGGER commerce_content_taxonomy_mapping_dirty AFTER INSERT OR UPDATE OR DELETE ON "CommerceTaxonomyMapping"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_content_source('taxonomy');
CREATE TRIGGER commerce_content_channel_release_dirty AFTER INSERT OR UPDATE OF "revokedAt" OR DELETE ON "CommerceChannelMediaRelease"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_content_source('media');
CREATE TRIGGER commerce_content_media_release_dirty AFTER INSERT OR UPDATE OF "revokedAt" OR DELETE ON "InventoryMediaRelease"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_content_source('media');
CREATE TRIGGER commerce_content_media_assignment_dirty AFTER INSERT OR UPDATE OF "detachedAt", visibility, role, kind, "assetId", "ownerKind", "articleId", "variantGroupId" OR DELETE ON "InventoryMediaAssignment"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_content_source('media');
CREATE TRIGGER commerce_content_media_version_dirty AFTER UPDATE OF "distributionSafe", "validFrom", "validUntil", "fileId", issuer, "issuedOn" OR DELETE ON "InventoryMediaVersion"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_content_source('media');
CREATE TRIGGER commerce_content_media_file_dirty AFTER UPDATE OF "deletedAt" OR DELETE ON "File"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_content_source('file');
CREATE TRIGGER commerce_content_media_exclusion_dirty AFTER INSERT OR UPDATE OR DELETE ON "InventoryVariantMediaExclusion"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_content_source('media');
CREATE TRIGGER commerce_content_media_preference_dirty AFTER INSERT OR UPDATE OR DELETE ON "InventoryVariantMediaPreference"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_content_source('media');
CREATE TRIGGER commerce_content_media_group_dirty AFTER INSERT OR UPDATE OR DELETE ON "InventoryVariantMediaGroupPreference"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_content_source('media');
CREATE TRIGGER commerce_content_media_variant_dirty AFTER INSERT OR UPDATE OR DELETE ON "InventoryVariant"
  FOR EACH ROW EXECUTE FUNCTION commerce_dirty_content_source('media');

COMMIT;
