BEGIN;

-- Operational buckets use UTC instants. Reports translate the bounds to the
-- site's calendar, including the 23- and 25-hour days around clock changes.
CREATE TABLE analytics.quality_counts (
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  site_id uuid NOT NULL,
  bucket timestamptz NOT NULL,
  kind text NOT NULL CHECK (kind IN (
    'accepted', 'duplicate', 'rejected', 'processed', 'quarantined', 'retry', 'unmapped_business'
  )),
  count bigint NOT NULL CHECK (count > 0),
  last_at timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, project_id, site_id, bucket, kind),
  FOREIGN KEY (workspace_id, project_id, site_id) REFERENCES analytics.sites
);
CREATE TABLE analytics.quality_site_policy (
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  site_id uuid NOT NULL,
  effective_at timestamptz NOT NULL,
  active boolean NOT NULL,
  PRIMARY KEY (workspace_id, project_id, site_id, effective_at),
  FOREIGN KEY (workspace_id, project_id, site_id) REFERENCES analytics.sites
);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['quality_counts', 'quality_site_policy'] LOOP
    EXECUTE format('ALTER TABLE analytics.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE analytics.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY tenant ON analytics.%I AS RESTRICTIVE USING (
        workspace_id=nullif(current_setting(''app.workspace_id'',true),'''')::uuid AND
        project_id=nullif(current_setting(''app.project_id'',true),'''')::uuid AND
        site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid
      )', table_name);
  END LOOP;
END $$;

CREATE POLICY ingest_read ON analytics.quality_counts FOR SELECT TO orbit_analytics_ingest
  USING (kind IN ('accepted', 'duplicate', 'rejected'));
CREATE POLICY ingest_insert ON analytics.quality_counts FOR INSERT TO orbit_analytics_ingest
  WITH CHECK (kind IN ('accepted', 'duplicate', 'rejected'));
CREATE POLICY ingest_update ON analytics.quality_counts FOR UPDATE TO orbit_analytics_ingest
  USING (kind IN ('accepted', 'duplicate', 'rejected'));
CREATE POLICY worker_read ON analytics.quality_counts FOR SELECT TO orbit_analytics_worker USING (true);
CREATE POLICY worker_insert ON analytics.quality_counts FOR INSERT TO orbit_analytics_worker
  WITH CHECK (kind IN ('processed', 'quarantined', 'retry', 'unmapped_business'));
CREATE POLICY worker_update ON analytics.quality_counts FOR UPDATE TO orbit_analytics_worker
  USING (kind IN ('processed', 'quarantined', 'retry', 'unmapped_business'));
CREATE POLICY worker_delete ON analytics.quality_counts FOR DELETE TO orbit_analytics_worker USING (true);
CREATE POLICY reader ON analytics.quality_counts FOR SELECT TO orbit_analytics_report USING (true);
CREATE POLICY reader ON analytics.quality_site_policy FOR SELECT TO orbit_analytics_report USING (true);
GRANT SELECT, INSERT, UPDATE ON analytics.quality_counts TO orbit_analytics_ingest, orbit_analytics_worker;
GRANT DELETE ON analytics.quality_counts TO orbit_analytics_worker;
GRANT SELECT ON analytics.quality_counts, analytics.quality_site_policy TO orbit_analytics_report;

-- The initial policy sample describes the migration instant only.
INSERT INTO analytics.quality_site_policy
SELECT workspace_id, project_id, site_id, statement_timestamp(), enabled AND NOT suspended
FROM analytics.sites;
CREATE FUNCTION analytics.capture_quality_site_policy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
BEGIN
  IF TG_OP='UPDATE' AND (OLD.enabled AND NOT OLD.suspended) = (NEW.enabled AND NOT NEW.suspended) THEN
    RETURN NEW;
  END IF;
  INSERT INTO analytics.quality_site_policy
    VALUES (NEW.workspace_id, NEW.project_id, NEW.site_id, clock_timestamp(), NEW.enabled AND NOT NEW.suspended)
    ON CONFLICT (workspace_id, project_id, site_id, effective_at) DO UPDATE SET active=excluded.active;
  RETURN NEW;
END $$;
CREATE TRIGGER capture_quality_site_policy AFTER INSERT OR UPDATE OF enabled,suspended ON analytics.sites
FOR EACH ROW EXECUTE FUNCTION analytics.capture_quality_site_policy();
REVOKE ALL ON FUNCTION analytics.capture_quality_site_policy() FROM PUBLIC;

ALTER TABLE analytics.inbox ADD COLUMN quality_occurred_at timestamptz;
CREATE INDEX inbox_quality_range ON analytics.inbox(workspace_id, project_id, site_id, quality_occurred_at);

CREATE FUNCTION analytics.quality_queue()
RETURNS TABLE(pending bigint, quarantined bigint, "derivedPending" bigint,
              "oldestPendingAgeSeconds" double precision, "derivedOldestAgeSeconds" double precision,
              "unplacedRows" bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
  WITH scoped_inbox AS (
    SELECT received_at, quality_occurred_at, state FROM analytics.inbox
    WHERE workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid
      AND project_id=nullif(current_setting('app.project_id',true),'')::uuid
      AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  ), scoped_derived AS (
    SELECT dirty_at FROM analytics.derived_dirty
    WHERE workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid
      AND project_id=nullif(current_setting('app.project_id',true),'')::uuid
      AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  )
  SELECT count(*) FILTER(WHERE state='pending'), count(*) FILTER(WHERE state='quarantined'),
    (SELECT count(*) FROM scoped_derived),
    max(greatest(0,extract(epoch FROM now()-received_at))) FILTER(WHERE state='pending')::double precision,
    (SELECT max(greatest(0,extract(epoch FROM now()-dirty_at)))::double precision FROM scoped_derived),
    count(*) FILTER(WHERE quality_occurred_at IS NULL)
  FROM scoped_inbox
$$;

CREATE FUNCTION analytics.quality_period_queue(from_at timestamptz, to_at timestamptz, zone text)
RETURNS TABLE(day text, pending bigint, quarantined bigint, derived bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
  WITH queued AS (
    SELECT to_char(quality_occurred_at AT TIME ZONE zone,'YYYY-MM-DD') AS day,
      count(*) FILTER(WHERE state='pending') AS pending,
      count(*) FILTER(WHERE state='quarantined') AS quarantined,
      0::bigint AS derived
    FROM analytics.inbox
    WHERE workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid
      AND project_id=nullif(current_setting('app.project_id',true),'')::uuid
      AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
      AND quality_occurred_at>=from_at AND quality_occurred_at<to_at GROUP BY 1
    UNION ALL
    SELECT to_char(e.occurred_at AT TIME ZONE zone,'YYYY-MM-DD'), 0, 0, count(DISTINCT e.event_id)
    FROM analytics.derived_dirty d JOIN analytics.events e USING(workspace_id,project_id,site_id,event_id)
    WHERE d.workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid
      AND d.project_id=nullif(current_setting('app.project_id',true),'')::uuid
      AND d.site_id=nullif(current_setting('app.site_id',true),'')::uuid
      AND e.occurred_at>=from_at AND e.occurred_at<to_at GROUP BY 1
  )
  SELECT queued.day, sum(queued.pending)::bigint, sum(queued.quarantined)::bigint, sum(queued.derived)::bigint
  FROM queued GROUP BY queued.day
$$;

-- An independent monitor can record collector failures while HTTP is down.
-- Its role cannot read projects, site config, or analytics facts.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='orbit_analytics_monitor') THEN
    CREATE ROLE orbit_analytics_monitor NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA analytics TO orbit_analytics_monitor;

CREATE TABLE analytics.quality_service_checks (
  service text NOT NULL CHECK (service IN ('collector','worker')),
  bucket timestamptz NOT NULL,
  checked_at timestamptz NOT NULL,
  last_healthy boolean NOT NULL,
  failure_seen boolean NOT NULL,
  PRIMARY KEY (service,bucket)
);
CREATE INDEX quality_service_checks_range ON analytics.quality_service_checks(bucket);

CREATE FUNCTION analytics.record_quality_service_check(service_name text, ok boolean) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
  INSERT INTO analytics.quality_service_checks AS q
    VALUES(service_name,date_trunc('minute',statement_timestamp(),'UTC'),statement_timestamp(),ok,NOT ok)
    ON CONFLICT (service,bucket) DO UPDATE
    SET checked_at=greatest(q.checked_at,excluded.checked_at),
        last_healthy=CASE WHEN excluded.checked_at>=q.checked_at THEN excluded.last_healthy ELSE q.last_healthy END,
        failure_seen=q.failure_seen OR excluded.failure_seen
$$;
CREATE FUNCTION analytics.record_collector_quality_probe(ok boolean) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
  SELECT analytics.record_quality_service_check('collector',ok)
$$;
CREATE FUNCTION analytics.record_worker_quality_heartbeat() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
  SELECT analytics.record_quality_service_check('worker',true)
$$;
CREATE FUNCTION analytics.quality_service_status()
RETURNS TABLE(service text, checked_at timestamptz, last_healthy boolean)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
  SELECT DISTINCT ON(q.service) q.service,q.checked_at,q.last_healthy
  FROM analytics.quality_service_checks q ORDER BY q.service,q.bucket DESC
$$;
CREATE FUNCTION analytics.quality_service_coverage(from_at timestamptz, to_at timestamptz, zone text)
RETURNS TABLE(day text, service text, checked integer, failures integer)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
  SELECT to_char(bucket AT TIME ZONE zone,'YYYY-MM-DD'),q.service,
    count(*)::integer,count(*) FILTER(WHERE failure_seen)::integer
  FROM analytics.quality_service_checks q
  WHERE bucket>=from_at AND bucket<to_at GROUP BY 1,2
$$;
CREATE FUNCTION analytics.retain_quality_service_checks() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
  WITH expired AS (
    SELECT service,bucket FROM analytics.quality_service_checks
    WHERE bucket<now()-interval '366 days' LIMIT 10000
  )
  DELETE FROM analytics.quality_service_checks q USING expired e
  WHERE q.service=e.service AND q.bucket=e.bucket
$$;

REVOKE ALL ON FUNCTION analytics.quality_queue(),
  analytics.quality_period_queue(timestamptz,timestamptz,text),
  analytics.record_quality_service_check(text,boolean),
  analytics.record_collector_quality_probe(boolean),
  analytics.record_worker_quality_heartbeat(),
  analytics.quality_service_status(),
  analytics.quality_service_coverage(timestamptz,timestamptz,text),
  analytics.retain_quality_service_checks()
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.record_collector_quality_probe(boolean) TO orbit_analytics_monitor;
GRANT EXECUTE ON FUNCTION analytics.record_worker_quality_heartbeat(),analytics.retain_quality_service_checks() TO orbit_analytics_worker;
GRANT EXECUTE ON FUNCTION analytics.quality_service_status() TO orbit_analytics_ingest,orbit_analytics_worker,orbit_analytics_report;
GRANT EXECUTE ON FUNCTION analytics.quality_queue(),analytics.quality_period_queue(timestamptz,timestamptz,text),
  analytics.quality_service_coverage(timestamptz,timestamptz,text) TO orbit_analytics_report;

COMMIT;
