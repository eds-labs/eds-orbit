-- Apply once to a dedicated EMPTY analytics database using its bootstrap administrator.
-- No credentials are created here. Assign login roles membership separately.
BEGIN;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='orbit_analytics_ingest') THEN CREATE ROLE orbit_analytics_ingest NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='orbit_analytics_worker') THEN CREATE ROLE orbit_analytics_worker NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='orbit_analytics_report') THEN CREATE ROLE orbit_analytics_report NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='orbit_analytics_provision') THEN CREATE ROLE orbit_analytics_provision NOLOGIN; END IF;
END $$;
CREATE SCHEMA analytics;
REVOKE ALL ON SCHEMA analytics FROM PUBLIC;
GRANT USAGE ON SCHEMA analytics TO orbit_analytics_ingest,orbit_analytics_worker,orbit_analytics_report,orbit_analytics_provision;
CREATE TABLE analytics.sites (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, site_id uuid NOT NULL,
 tracking_id text NOT NULL UNIQUE CHECK(length(tracking_id) BETWEEN 16 AND 128),
 allowed_origins text[] NOT NULL, consent_required boolean NOT NULL DEFAULT true,
 enabled boolean NOT NULL DEFAULT false, retention_days integer NOT NULL DEFAULT 90 CHECK(retention_days BETWEEN 1 AND 730),
 config_version integer NOT NULL DEFAULT 1 CHECK(config_version > 0), valid_until timestamptz NOT NULL,
 PRIMARY KEY(workspace_id,project_id,site_id)
);
CREATE TABLE analytics.dedupe (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, site_id uuid NOT NULL, event_id uuid NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace_id,project_id,site_id,event_id),
 FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
CREATE TABLE analytics.inbox (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, site_id uuid NOT NULL, event_id uuid NOT NULL,
 payload jsonb NOT NULL CHECK(octet_length(payload::text)<8192), received_at timestamptz NOT NULL DEFAULT now(),
 attempts integer NOT NULL DEFAULT 0, available_at timestamptz NOT NULL DEFAULT now(), lease_until timestamptz, lease_token uuid,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','quarantined')),
 PRIMARY KEY(workspace_id,project_id,site_id,event_id),
 FOREIGN KEY(workspace_id,project_id,site_id,event_id) REFERENCES analytics.dedupe
);
CREATE INDEX inbox_pending ON analytics.inbox(available_at,lease_until) WHERE state='pending';
CREATE TABLE analytics.events (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, site_id uuid NOT NULL, event_id uuid NOT NULL,
 occurred_at timestamptz NOT NULL, received_at timestamptz NOT NULL, payload jsonb NOT NULL,
 PRIMARY KEY(workspace_id,project_id,site_id,event_id,occurred_at),
 FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
) PARTITION BY RANGE(occurred_at);
-- Cover accepted late arrivals and the next two months at bootstrap.
DO $$ DECLARE start_at date; end_at date; partition_name text; month_offset integer; BEGIN
 FOR month_offset IN -1..2 LOOP
  start_at := (date_trunc('month',current_timestamp AT TIME ZONE 'UTC') + make_interval(months=>month_offset))::date;
  end_at := (start_at + interval '1 month')::date;
  partition_name := 'events_' || to_char(start_at,'YYYYMM');
  EXECUTE format('CREATE TABLE analytics.%I PARTITION OF analytics.events FOR VALUES FROM (%L) TO (%L)',partition_name,start_at::text || ' 00:00:00+00',end_at::text || ' 00:00:00+00');
  EXECUTE format('ALTER TABLE analytics.%I ENABLE ROW LEVEL SECURITY',partition_name);
  EXECUTE format('ALTER TABLE analytics.%I FORCE ROW LEVEL SECURITY',partition_name);
  -- No direct child grants; access only through the RLS-protected partition parent.
 END LOOP;
END $$;
-- Fallback preserves capture across maintenance outages; future partitions require a maintenance owner.
CREATE TABLE analytics.events_default PARTITION OF analytics.events DEFAULT;
CREATE INDEX events_site_time ON analytics.events(workspace_id,project_id,site_id,occurred_at);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['sites','dedupe','inbox','events','events_default'] LOOP
  EXECUTE format('ALTER TABLE analytics.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE analytics.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY tenant ON analytics.%I USING (workspace_id=nullif(current_setting(''app.workspace_id'',true),'''')::uuid AND project_id=nullif(current_setting(''app.project_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid) WITH CHECK (workspace_id=nullif(current_setting(''app.workspace_id'',true),'''')::uuid AND project_id=nullif(current_setting(''app.project_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid)',t);
 END LOOP;
END $$;
GRANT SELECT ON analytics.sites TO orbit_analytics_ingest,orbit_analytics_worker,orbit_analytics_report;
GRANT SELECT,INSERT ON analytics.dedupe TO orbit_analytics_ingest;
GRANT INSERT ON analytics.inbox TO orbit_analytics_ingest;
GRANT SELECT,UPDATE,DELETE ON analytics.inbox TO orbit_analytics_worker;
GRANT SELECT,DELETE ON analytics.dedupe TO orbit_analytics_worker;
GRANT SELECT,INSERT,DELETE ON analytics.events TO orbit_analytics_worker;
GRANT SELECT ON analytics.events TO orbit_analytics_report;
GRANT SELECT,INSERT,UPDATE ON analytics.sites TO orbit_analytics_provision;
-- Bootstrap owner must be a dedicated administrator with BYPASSRLS. Fixed search path;
-- callers can execute only these narrow lookups, never supply SQL or tenant identities.
CREATE FUNCTION analytics.lookup_site(public_id text) RETURNS SETOF analytics.sites
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
 SELECT * FROM analytics.sites WHERE tracking_id=public_id AND enabled AND valid_until>now()
$$;
REVOKE ALL ON FUNCTION analytics.lookup_site(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.lookup_site(text) TO orbit_analytics_ingest;
CREATE FUNCTION analytics.pending_scopes(batch_limit integer)
RETURNS TABLE(workspace_id uuid,project_id uuid,site_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
 SELECT i.workspace_id,i.project_id,i.site_id FROM analytics.inbox i
 WHERE i.state='pending' AND i.available_at<=now() AND (i.lease_until IS NULL OR i.lease_until<now())
 GROUP BY i.workspace_id,i.project_id,i.site_id ORDER BY min(i.available_at)
 LIMIT greatest(1,least(batch_limit,100))
$$;
REVOKE ALL ON FUNCTION analytics.pending_scopes(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.pending_scopes(integer) TO orbit_analytics_worker;
CREATE FUNCTION analytics.lock_site(expected_version integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
BEGIN
 PERFORM 1 FROM analytics.sites WHERE workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid
 AND project_id=nullif(current_setting('app.project_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND enabled AND valid_until>now() AND config_version=expected_version FOR SHARE;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION analytics.lock_site(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.lock_site(integer) TO orbit_analytics_ingest;
COMMIT;
