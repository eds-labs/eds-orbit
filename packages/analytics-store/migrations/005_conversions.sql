BEGIN;
ALTER TABLE analytics.sites ADD COLUMN conversion_config jsonb NOT NULL DEFAULT '{"goals":[],"funnels":[]}';
CREATE TABLE analytics.goal_definitions (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,goal_id uuid NOT NULL,revision integer NOT NULL CHECK(revision>0),definition jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace_id,project_id,site_id,goal_id,revision),FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
CREATE TABLE analytics.funnel_definitions (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,funnel_id uuid NOT NULL,revision integer NOT NULL CHECK(revision>0),definition jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace_id,project_id,site_id,funnel_id,revision),FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
CREATE TABLE analytics.goal_windows (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,goal_id uuid NOT NULL,revision integer NOT NULL,starts_at timestamptz NOT NULL,ends_at timestamptz,
 PRIMARY KEY(workspace_id,project_id,site_id,goal_id,revision,starts_at),FOREIGN KEY(workspace_id,project_id,site_id,goal_id,revision) REFERENCES analytics.goal_definitions,
 CHECK(ends_at IS NULL OR ends_at>=starts_at)
);
CREATE UNIQUE INDEX goal_current_window ON analytics.goal_windows(workspace_id,project_id,site_id,goal_id) WHERE ends_at IS NULL;
CREATE TABLE analytics.funnel_windows (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,funnel_id uuid NOT NULL,revision integer NOT NULL,starts_at timestamptz NOT NULL,ends_at timestamptz,
 PRIMARY KEY(workspace_id,project_id,site_id,funnel_id,revision,starts_at),FOREIGN KEY(workspace_id,project_id,site_id,funnel_id,revision) REFERENCES analytics.funnel_definitions,
 CHECK(ends_at IS NULL OR ends_at>=starts_at)
);
CREATE UNIQUE INDEX funnel_current_window ON analytics.funnel_windows(workspace_id,project_id,site_id,funnel_id) WHERE ends_at IS NULL;
CREATE TABLE analytics.conversion_keys (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,business_key uuid NOT NULL,event_id uuid NOT NULL,received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace_id,project_id,site_id,business_key),FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
CREATE TABLE analytics.conversion_facts (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,event_id uuid NOT NULL,goal_id uuid NOT NULL,goal_revision integer NOT NULL,
 occurred_at timestamptz NOT NULL,received_at timestamptz NOT NULL,session_id uuid,visitor_id uuid,
 value_minor bigint,currency text,source text NOT NULL CHECK(source IN ('browser','server')),currency_mismatch boolean NOT NULL DEFAULT false,
 definition_snapshot jsonb NOT NULL,materialized_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace_id,project_id,site_id,event_id,goal_id,goal_revision),FOREIGN KEY(workspace_id,project_id,site_id,goal_id,goal_revision) REFERENCES analytics.goal_definitions,
 CHECK((value_minor IS NULL)=(currency IS NULL)),CHECK(value_minor IS NULL OR (value_minor>=0 AND source='server'))
);
CREATE INDEX conversion_facts_range ON analytics.conversion_facts(workspace_id,project_id,site_id,occurred_at);
CREATE INDEX conversion_facts_session ON analytics.conversion_facts(workspace_id,project_id,site_id,session_id,occurred_at);
CREATE INDEX conversion_keys_retention ON analytics.conversion_keys(workspace_id,project_id,site_id,received_at);
DO $$ DECLARE t text;BEGIN
 FOREACH t IN ARRAY ARRAY['goal_definitions','funnel_definitions','goal_windows','funnel_windows','conversion_keys','conversion_facts'] LOOP
 EXECUTE format('ALTER TABLE analytics.%I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE analytics.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY tenant ON analytics.%I USING(workspace_id=nullif(current_setting(''app.workspace_id'',true),'''')::uuid AND project_id=nullif(current_setting(''app.project_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid) WITH CHECK(workspace_id=nullif(current_setting(''app.workspace_id'',true),'''')::uuid AND project_id=nullif(current_setting(''app.project_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid)',t);
 END LOOP;
END $$;
GRANT SELECT,INSERT,UPDATE ON analytics.goal_definitions,analytics.funnel_definitions,analytics.goal_windows,analytics.funnel_windows TO orbit_analytics_provision;
GRANT SELECT ON analytics.goal_definitions,analytics.funnel_definitions,analytics.goal_windows,analytics.funnel_windows TO orbit_analytics_worker,orbit_analytics_report;
GRANT SELECT,INSERT ON analytics.conversion_keys TO orbit_analytics_ingest;
GRANT SELECT,DELETE ON analytics.conversion_keys TO orbit_analytics_worker;
GRANT SELECT,INSERT,DELETE ON analytics.conversion_facts TO orbit_analytics_worker;
GRANT SELECT ON analytics.conversion_facts TO orbit_analytics_report;
ALTER TABLE analytics.derived_dirty DROP CONSTRAINT derived_dirty_kind_check;
ALTER TABLE analytics.derived_dirty ADD CHECK(kind IN ('day','session','visitor','conversion'));
CREATE FUNCTION analytics.conversion_report_pending(from_at timestamptz,to_at timestamptz) RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
 SELECT count(*) FROM analytics.derived_dirty d JOIN analytics.events e USING(workspace_id,project_id,site_id,event_id)
 WHERE d.kind='conversion' AND e.occurred_at>=from_at AND e.occurred_at<to_at AND d.workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid AND d.project_id=nullif(current_setting('app.project_id',true),'')::uuid AND d.site_id=nullif(current_setting('app.site_id',true),'')::uuid
$$;
REVOKE ALL ON FUNCTION analytics.conversion_report_pending(timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.conversion_report_pending(timestamptz,timestamptz) TO orbit_analytics_report,orbit_analytics_worker;
COMMIT;
