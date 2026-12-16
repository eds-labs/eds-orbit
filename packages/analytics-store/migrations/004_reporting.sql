BEGIN;
ALTER TABLE analytics.sessions ALTER COLUMN entry_url DROP NOT NULL;
ALTER TABLE analytics.sessions ALTER COLUMN exit_url DROP NOT NULL;
ALTER TABLE analytics.aggregates ADD COLUMN timezone text NOT NULL DEFAULT 'UTC';
ALTER TABLE analytics.aggregates DROP CONSTRAINT aggregates_pkey;
ALTER TABLE analytics.aggregates ADD PRIMARY KEY(workspace_id,project_id,site_id,period_start,granularity,dimension,dimension_value,source,definition_version,timezone);
CREATE TABLE analytics.derived_dirty (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,event_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('day','session','visitor')),item_key text NOT NULL,dirty_at timestamptz NOT NULL DEFAULT now(),
 available_at timestamptz NOT NULL DEFAULT now(),attempts integer NOT NULL DEFAULT 0,
 PRIMARY KEY(workspace_id,project_id,site_id,event_id,kind),FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
ALTER TABLE analytics.derived_dirty ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.derived_dirty FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON analytics.derived_dirty USING(workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid AND project_id=nullif(current_setting('app.project_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid) WITH CHECK(workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid AND project_id=nullif(current_setting('app.project_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE,DELETE ON analytics.derived_dirty TO orbit_analytics_worker;
CREATE INDEX derived_due ON analytics.derived_dirty(available_at,dirty_at);
CREATE OR REPLACE FUNCTION analytics.pending_scopes(batch_limit integer)
RETURNS TABLE(workspace_id uuid,project_id uuid,site_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
 SELECT q.workspace_id,q.project_id,q.site_id FROM (
 SELECT i.workspace_id,i.project_id,i.site_id,i.available_at FROM analytics.inbox i WHERE i.state='pending' AND i.available_at<=now() AND(i.lease_until IS NULL OR i.lease_until<now())
 UNION ALL SELECT d.workspace_id,d.project_id,d.site_id,d.available_at FROM analytics.derived_dirty d WHERE d.available_at<=now()
 ) q GROUP BY q.workspace_id,q.project_id,q.site_id ORDER BY min(q.available_at) LIMIT greatest(1,least(batch_limit,100))
$$;
CREATE FUNCTION analytics.derived_status() RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$ SELECT count(*) FROM analytics.derived_dirty $$;
REVOKE ALL ON FUNCTION analytics.derived_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.derived_status() TO orbit_analytics_worker,orbit_analytics_ingest;

CREATE INDEX events_session_lookup ON analytics.events(workspace_id,project_id,site_id,(payload->>'sessionId'),occurred_at,event_id) WHERE payload ? 'sessionId';
CREATE INDEX events_visitor_lookup ON analytics.events(workspace_id,project_id,site_id,(payload->>'visitorId'),occurred_at) WHERE payload ? 'visitorId';
CREATE FUNCTION analytics.referrer_host(payload jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$ SELECT lower(coalesce(substring(payload->>'referrer' FROM '^https?://([^/:]+)'),'')) $$;
CREATE FUNCTION analytics.search_engine(payload jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,analytics AS $$
 SELECT CASE
 WHEN analytics.referrer_host(payload) ~ '(^|\.)google\.(com|de|at|ch|fr|es|it|co\.uk|ca|com\.au)$' THEN 'google'
 WHEN analytics.referrer_host(payload) ~ '(^|\.)bing\.com$' THEN 'bing'
 WHEN analytics.referrer_host(payload) ~ '(^|\.)duckduckgo\.com$' THEN 'duckduckgo'
 WHEN analytics.referrer_host(payload) ~ '(^|\.)search\.yahoo\.com$' THEN 'yahoo'
 WHEN analytics.referrer_host(payload) ~ '(^|\.)ecosia\.org$' THEN 'ecosia'
 WHEN analytics.referrer_host(payload) ~ '(^|\.)search\.brave\.com$' THEN 'brave'
 ELSE 'unknown' END
$$;
CREATE FUNCTION analytics.social_network(payload jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,analytics AS $$
 SELECT CASE
 WHEN analytics.referrer_host(payload) ~ '(^|\.)(facebook\.com|fb\.com)$' THEN 'facebook'
 WHEN analytics.referrer_host(payload) ~ '(^|\.)instagram\.com$' THEN 'instagram'
 WHEN analytics.referrer_host(payload) ~ '(^|\.)linkedin\.com$' THEN 'linkedin'
 WHEN analytics.referrer_host(payload) ~ '(^|\.)(twitter\.com|x\.com|t\.co)$' THEN 'x'
 WHEN analytics.referrer_host(payload) ~ '(^|\.)pinterest\.(com|de)$' THEN 'pinterest'
 WHEN analytics.referrer_host(payload) ~ '(^|\.)youtube\.com$' THEN 'youtube'
 WHEN analytics.referrer_host(payload) ~ '(^|\.)tiktok\.com$' THEN 'tiktok'
 ELSE 'unknown' END
$$;
CREATE FUNCTION analytics.acquisition_source(payload jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,analytics AS $$
 SELECT CASE
 WHEN lower(payload#>>'{campaign,medium}')='organic' THEN 'organic_search'
 WHEN lower(payload#>>'{campaign,medium}') IN ('cpc','ppc','paidsearch','paid-search') THEN 'paid_search'
 WHEN lower(payload#>>'{campaign,medium}') IN ('paid_social','paidsocial','paid-social') THEN 'paid_social'
 WHEN lower(payload#>>'{campaign,medium}') IN ('email','newsletter') THEN 'email'
 WHEN lower(payload#>>'{campaign,medium}') IN ('social','social-network') THEN 'social'
 WHEN payload#>>'{campaign,source}' IS NOT NULL THEN 'campaign'
 WHEN analytics.search_engine(payload)<>'unknown' THEN 'organic_search'
 WHEN analytics.social_network(payload)<>'unknown' THEN 'social'
 WHEN analytics.referrer_host(payload)='' OR analytics.referrer_host(payload)=lower(substring(payload->>'url' FROM '^https?://([^/:]+)')) THEN 'direct'
 ELSE 'referral' END
$$;
REVOKE ALL ON FUNCTION analytics.referrer_host(jsonb),analytics.search_engine(jsonb),analytics.social_network(jsonb),analytics.acquisition_source(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.referrer_host(jsonb),analytics.search_engine(jsonb),analytics.social_network(jsonb),analytics.acquisition_source(jsonb) TO orbit_analytics_report,orbit_analytics_worker;
-- Site-scoped quality is visible to reports, never inbox payloads.
CREATE FUNCTION analytics.report_quality() RETURNS TABLE(pending bigint,quarantined bigint,"derivedPending" bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
 SELECT count(*) FILTER(WHERE state='pending'),count(*) FILTER(WHERE state='quarantined'),(SELECT count(*) FROM analytics.derived_dirty WHERE workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid AND project_id=nullif(current_setting('app.project_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid) FROM analytics.inbox
 WHERE workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid AND project_id=nullif(current_setting('app.project_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
$$;
REVOKE ALL ON FUNCTION analytics.report_quality() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.report_quality() TO orbit_analytics_report,orbit_analytics_worker;
CREATE FUNCTION analytics.derived_monitor() RETURNS TABLE(pending bigint,"oldestAgeSeconds" double precision) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$ SELECT count(*),greatest(0,extract(epoch FROM now()-min(dirty_at)))::double precision FROM analytics.derived_dirty $$;
REVOKE ALL ON FUNCTION analytics.derived_monitor() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.derived_monitor() TO orbit_analytics_worker,orbit_analytics_ingest;
COMMIT;
