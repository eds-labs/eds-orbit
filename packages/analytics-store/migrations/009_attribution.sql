BEGIN;
ALTER TABLE analytics.sites
  ADD COLUMN campaign_catalog jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(campaign_catalog)='array' AND jsonb_array_length(campaign_catalog)<=100),
  ADD COLUMN attribution_internal_hosts text[] NOT NULL DEFAULT '{}' CHECK (cardinality(attribution_internal_hosts)<=50);

-- A server outcome can use only the browser observation already verified by AP02.
-- Keep older outcomes intact. The proof reference expires with the underlying observation.
ALTER TABLE analytics.conversion_facts
  ADD COLUMN attribution_browser_event_id uuid,
  ADD CONSTRAINT attribution_browser_proof_scope CHECK (
    attribution_browser_event_id IS NULL OR (
      business_version IS NOT DISTINCT FROM 2 AND source='server' AND session_id IS NOT NULL AND visitor_id IS NOT NULL
    )
  );

CREATE INDEX events_attribution_visitor ON analytics.events(
  workspace_id,project_id,site_id,(payload->>'visitorId'),occurred_at,event_id
) WHERE payload ? 'attributionAcquisition' AND payload ? 'visitorId';
CREATE INDEX events_attribution_session ON analytics.events(
  workspace_id,project_id,site_id,(payload->>'sessionId'),occurred_at,event_id
) WHERE payload ? 'attributionAcquisition' AND payload ? 'sessionId';
COMMIT;
