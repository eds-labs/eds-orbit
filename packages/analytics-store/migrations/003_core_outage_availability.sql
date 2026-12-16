BEGIN;
-- Refresh deadline is observational. Explicit availability changes alone stop capture.
ALTER TABLE analytics.sites ADD COLUMN suspended boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN analytics.sites.valid_until IS 'Expected configuration refresh deadline for monitoring; stale configuration remains active during Core outages.';
COMMENT ON COLUMN analytics.sites.suspended IS 'Explicit Core-projected organization/project/module availability suspension, independent of owner site configuration version.';
CREATE OR REPLACE FUNCTION analytics.lookup_site(public_id text) RETURNS SETOF analytics.sites
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
 SELECT * FROM analytics.sites WHERE tracking_id=public_id AND enabled AND NOT suspended
$$;
CREATE OR REPLACE FUNCTION analytics.authenticate_server(public_id text,digest text) RETURNS SETOF analytics.sites
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
 SELECT s.* FROM analytics.sites s JOIN analytics.server_credentials c USING(workspace_id,project_id,site_id)
 WHERE s.tracking_id=public_id AND s.enabled AND NOT s.suspended AND c.secret_hash=digest
$$;
CREATE OR REPLACE FUNCTION analytics.lock_site(expected_version integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
BEGIN
 PERFORM 1 FROM analytics.sites WHERE workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid
 AND project_id=nullif(current_setting('app.project_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND enabled AND NOT suspended AND config_version=expected_version FOR SHARE;
 RETURN FOUND;
END $$;
CREATE OR REPLACE FUNCTION analytics.monitor_status()
RETURNS TABLE(pending bigint,quarantined bigint,"oldestPendingAgeSeconds" double precision,"expiredSites" bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
 SELECT (SELECT count(*) FROM analytics.inbox WHERE state='pending'),(SELECT count(*) FROM analytics.inbox WHERE state='quarantined'),
 (SELECT greatest(0,extract(epoch FROM now()-min(received_at)))::double precision FROM analytics.inbox WHERE state='pending'),
 (SELECT count(*) FROM analytics.sites WHERE enabled AND NOT suspended AND valid_until<=now())
$$;
-- CREATE OR REPLACE preserves the narrowly assigned EXECUTE grants from prior migrations.
COMMIT;
