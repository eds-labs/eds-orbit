BEGIN;
ALTER TABLE analytics.sites ADD COLUMN name text NOT NULL DEFAULT 'Website' CHECK(length(name) BETWEEN 1 AND 120);
ALTER TABLE analytics.sites ADD COLUMN kind text NOT NULL DEFAULT 'website' CHECK(kind IN ('website','app'));
ALTER TABLE analytics.sites ADD COLUMN timezone text NOT NULL DEFAULT 'UTC';
ALTER TABLE analytics.sites ADD COLUMN retention_checked_at timestamptz NOT NULL DEFAULT '-infinity';
CREATE POLICY project_management ON analytics.sites TO orbit_analytics_provision,orbit_analytics_report
USING (workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid AND project_id=nullif(current_setting('app.project_id',true),'')::uuid AND current_setting('app.site_id',true)='');
CREATE TABLE analytics.server_credentials (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,
 secret_hash text NOT NULL CHECK(secret_hash ~ '^[0-9a-f]{64}$'), updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace_id,project_id,site_id),FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
CREATE TABLE analytics.visitors (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,visitor_id uuid NOT NULL,
 first_seen_at timestamptz NOT NULL,last_seen_at timestamptz NOT NULL,
 PRIMARY KEY(workspace_id,project_id,site_id,visitor_id),FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
CREATE TABLE analytics.sessions (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,session_id uuid NOT NULL,
 visitor_id uuid,started_at timestamptz NOT NULL,last_seen_at timestamptz NOT NULL,
 entry_url text NOT NULL,exit_url text NOT NULL,event_count bigint NOT NULL CHECK(event_count>=0),pageviews bigint NOT NULL CHECK(pageviews>=0),
 PRIMARY KEY(workspace_id,project_id,site_id,session_id),FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
CREATE TABLE analytics.campaigns (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,campaign_id text NOT NULL,
 source text,medium text,name text,last_seen_at timestamptz NOT NULL,
 PRIMARY KEY(workspace_id,project_id,site_id,campaign_id),FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
CREATE TABLE analytics.goals (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,goal_id uuid NOT NULL,
 name text NOT NULL,kind text NOT NULL CHECK(kind IN ('url','event')),match_value text NOT NULL,
 enabled boolean NOT NULL DEFAULT true,definition_version integer NOT NULL DEFAULT 1,
 PRIMARY KEY(workspace_id,project_id,site_id,goal_id),FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
CREATE TABLE analytics.conversions (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,event_id uuid NOT NULL,goal_id uuid NOT NULL,
 occurred_at timestamptz NOT NULL,value_minor bigint,currency text CHECK(currency ~ '^[A-Z]{3}$'),source text NOT NULL,
 PRIMARY KEY(workspace_id,project_id,site_id,event_id,goal_id),FOREIGN KEY(workspace_id,project_id,site_id,goal_id) REFERENCES analytics.goals
);
CREATE TABLE analytics.aggregates (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,period_start timestamptz NOT NULL,
 granularity text NOT NULL CHECK(granularity IN ('hour','day')),dimension text NOT NULL DEFAULT 'all',dimension_value text NOT NULL DEFAULT '',
 source text NOT NULL DEFAULT 'orbit-native',definition_version integer NOT NULL DEFAULT 1,
 pageviews bigint NOT NULL DEFAULT 0,events bigint NOT NULL DEFAULT 0,sessions bigint,unique_visitors bigint,
 watermark timestamptz NOT NULL,complete boolean NOT NULL DEFAULT false,
 PRIMARY KEY(workspace_id,project_id,site_id,period_start,granularity,dimension,dimension_value,source,definition_version),
 FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
CREATE TABLE analytics.import_checkpoints (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,provider text NOT NULL,report text NOT NULL,
 cursor jsonb NOT NULL DEFAULT '{}',updated_at timestamptz NOT NULL DEFAULT now(),status text NOT NULL,
 PRIMARY KEY(workspace_id,project_id,site_id,provider,report),FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['server_credentials','visitors','sessions','campaigns','goals','conversions','aggregates','import_checkpoints'] LOOP
 EXECUTE format('ALTER TABLE analytics.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE analytics.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY tenant ON analytics.%I USING (workspace_id=nullif(current_setting(''app.workspace_id'',true),'''')::uuid AND project_id=nullif(current_setting(''app.project_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid) WITH CHECK (workspace_id=nullif(current_setting(''app.workspace_id'',true),'''')::uuid AND project_id=nullif(current_setting(''app.project_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid)',t);
 END LOOP;
END $$;
GRANT SELECT,INSERT,UPDATE,DELETE ON analytics.server_credentials TO orbit_analytics_provision;
GRANT SELECT,INSERT,UPDATE,DELETE ON analytics.goals TO orbit_analytics_provision;
GRANT SELECT,INSERT,UPDATE,DELETE ON analytics.visitors,analytics.sessions,analytics.campaigns,analytics.conversions,analytics.aggregates,analytics.import_checkpoints TO orbit_analytics_worker;
GRANT SELECT ON analytics.visitors,analytics.sessions,analytics.campaigns,analytics.goals,analytics.conversions,analytics.aggregates,analytics.import_checkpoints TO orbit_analytics_report;
GRANT UPDATE(retention_checked_at) ON analytics.sites TO orbit_analytics_worker;
CREATE INDEX visitors_retention ON analytics.visitors(workspace_id,project_id,site_id,last_seen_at);
CREATE INDEX sessions_retention ON analytics.sessions(workspace_id,project_id,site_id,last_seen_at);
CREATE INDEX campaigns_retention ON analytics.campaigns(workspace_id,project_id,site_id,last_seen_at);
CREATE INDEX conversions_retention ON analytics.conversions(workspace_id,project_id,site_id,occurred_at);
CREATE INDEX events_retention ON analytics.events(workspace_id,project_id,site_id,received_at);
CREATE INDEX dedupe_retention ON analytics.dedupe(workspace_id,project_id,site_id,received_at);
CREATE INDEX inbox_retention ON analytics.inbox(workspace_id,project_id,site_id,received_at);
CREATE INDEX sites_retention_schedule ON analytics.sites(retention_checked_at);
CREATE FUNCTION analytics.authenticate_server(public_id text,digest text) RETURNS SETOF analytics.sites
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
 SELECT s.* FROM analytics.sites s JOIN analytics.server_credentials c USING(workspace_id,project_id,site_id)
 WHERE s.tracking_id=public_id AND s.enabled AND s.valid_until>now() AND c.secret_hash=digest
$$;
REVOKE ALL ON FUNCTION analytics.authenticate_server(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.authenticate_server(text,text) TO orbit_analytics_ingest;
CREATE FUNCTION analytics.retention_scopes(batch_limit integer)
RETURNS TABLE(workspace_id uuid,project_id uuid,site_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
 SELECT workspace_id,project_id,site_id FROM analytics.sites WHERE retention_checked_at<now()-interval '1 hour'
 ORDER BY retention_checked_at,site_id LIMIT greatest(1,least(batch_limit,100))
$$;
REVOKE ALL ON FUNCTION analytics.retention_scopes(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.retention_scopes(integer) TO orbit_analytics_worker;
CREATE FUNCTION analytics.monitor_status()
RETURNS TABLE(pending bigint,quarantined bigint,"oldestPendingAgeSeconds" double precision,"expiredSites" bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
 SELECT (SELECT count(*) FROM analytics.inbox WHERE state='pending'),(SELECT count(*) FROM analytics.inbox WHERE state='quarantined'),
 (SELECT greatest(0,extract(epoch FROM now()-min(received_at)))::double precision FROM analytics.inbox WHERE state='pending'),
 (SELECT count(*) FROM analytics.sites WHERE enabled AND valid_until<=now())
$$;
REVOKE ALL ON FUNCTION analytics.monitor_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.monitor_status() TO orbit_analytics_worker,orbit_analytics_ingest;
COMMIT;
