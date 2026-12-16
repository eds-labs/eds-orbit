BEGIN;
DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='orbit_analytics_import') THEN CREATE ROLE orbit_analytics_import NOLOGIN;END IF;END $$;
GRANT USAGE ON SCHEMA analytics TO orbit_analytics_import;
CREATE TABLE analytics.historical_imports (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,import_id uuid NOT NULL,spec jsonb NOT NULL,spec_hash text NOT NULL,
 checkpoint integer NOT NULL DEFAULT 0,cursor jsonb,status text NOT NULL DEFAULT 'running' CHECK(status IN('running','complete')),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace_id,project_id,site_id,import_id),FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
CREATE TABLE analytics.historical_batches (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,import_id uuid NOT NULL,batch_id uuid NOT NULL,content_hash text NOT NULL,result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace_id,project_id,site_id,import_id,batch_id),FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
CREATE TABLE analytics.historical_rows (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,source_key text NOT NULL,connection_id uuid NOT NULL,external_site_id text NOT NULL,
 source_date date NOT NULL,report text NOT NULL,report_method text NOT NULL,timezone text NOT NULL,metric_definition text NOT NULL,segment text NOT NULL,
 correction_version integer NOT NULL CHECK(correction_version>0),content_hash text NOT NULL,payload jsonb NOT NULL,import_id uuid NOT NULL,imported_at timestamptz NOT NULL DEFAULT now(),source_received_at timestamptz NOT NULL,deleted boolean NOT NULL DEFAULT false,
 PRIMARY KEY(workspace_id,project_id,site_id,source_key),FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
CREATE TABLE analytics.historical_row_versions (
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,site_id uuid NOT NULL,source_key text NOT NULL,correction_version integer NOT NULL CHECK(correction_version>0),content_hash text NOT NULL,payload jsonb NOT NULL,import_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace_id,project_id,site_id,source_key,correction_version),FOREIGN KEY(workspace_id,project_id,site_id) REFERENCES analytics.sites
);
DO $$ DECLARE t text;BEGIN
 FOREACH t IN ARRAY ARRAY['historical_imports','historical_batches','historical_rows','historical_row_versions'] LOOP
 EXECUTE format('ALTER TABLE analytics.%I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE analytics.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY tenant ON analytics.%I USING(workspace_id=nullif(current_setting(''app.workspace_id'',true),'''')::uuid AND project_id=nullif(current_setting(''app.project_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid) WITH CHECK(workspace_id=nullif(current_setting(''app.workspace_id'',true),'''')::uuid AND project_id=nullif(current_setting(''app.project_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid)',t);
 END LOOP;
END $$;
GRANT SELECT ON analytics.goal_definitions TO orbit_analytics_import;
GRANT SELECT,INSERT,UPDATE ON analytics.historical_imports,analytics.historical_rows TO orbit_analytics_import;
GRANT SELECT,INSERT ON analytics.historical_batches,analytics.historical_row_versions TO orbit_analytics_import;
GRANT SELECT ON analytics.historical_imports,analytics.historical_rows TO orbit_analytics_report;
GRANT SELECT,DELETE ON analytics.historical_imports,analytics.historical_batches,analytics.historical_rows,analytics.historical_row_versions TO orbit_analytics_worker;
CREATE INDEX historical_rows_range ON analytics.historical_rows(workspace_id,project_id,site_id,connection_id,external_site_id,source_date,report);
CREATE INDEX historical_rows_retention ON analytics.historical_rows(workspace_id,project_id,site_id,imported_at);
CREATE INDEX historical_versions_retention ON analytics.historical_row_versions(workspace_id,project_id,site_id,created_at);
CREATE INDEX historical_batches_retention ON analytics.historical_batches(workspace_id,project_id,site_id,created_at);
CREATE INDEX historical_imports_retention ON analytics.historical_imports(workspace_id,project_id,site_id,updated_at);
-- Defense against accidental importer SQL changes: source identity and revisions never regress.
CREATE FUNCTION analytics.guard_historical_row() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,analytics AS $$
BEGIN
 IF (NEW.workspace_id,NEW.project_id,NEW.site_id,NEW.source_key,NEW.connection_id,NEW.external_site_id,NEW.source_date,NEW.report,NEW.report_method,NEW.timezone,NEW.metric_definition,NEW.segment) IS DISTINCT FROM (OLD.workspace_id,OLD.project_id,OLD.site_id,OLD.source_key,OLD.connection_id,OLD.external_site_id,OLD.source_date,OLD.report,OLD.report_method,OLD.timezone,OLD.metric_definition,OLD.segment) THEN RAISE EXCEPTION 'ANALYTICS_IMPORT_IDENTITY_IMMUTABLE';END IF;
 IF NEW.correction_version<OLD.correction_version OR(NEW.correction_version=OLD.correction_version AND (NEW.content_hash,NEW.payload,NEW.deleted) IS DISTINCT FROM (OLD.content_hash,OLD.payload,OLD.deleted)) THEN RAISE EXCEPTION 'ANALYTICS_IMPORT_REVISION_CONFLICT';END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION analytics.guard_historical_row() FROM PUBLIC;
CREATE TRIGGER historical_identity BEFORE UPDATE ON analytics.historical_rows FOR EACH ROW EXECUTE FUNCTION analytics.guard_historical_row();
CREATE FUNCTION analytics.guard_historical_import() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,analytics AS $$
BEGIN
 IF (NEW.workspace_id,NEW.project_id,NEW.site_id,NEW.import_id,NEW.spec,NEW.spec_hash) IS DISTINCT FROM (OLD.workspace_id,OLD.project_id,OLD.site_id,OLD.import_id,OLD.spec,OLD.spec_hash) THEN RAISE EXCEPTION 'ANALYTICS_IMPORT_SPEC_CONFLICT';END IF;
 IF NEW.checkpoint<OLD.checkpoint OR(OLD.status='complete' AND NEW.status<>'complete') THEN RAISE EXCEPTION 'ANALYTICS_IMPORT_CHECKPOINT_CONFLICT';END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION analytics.guard_historical_import() FROM PUBLIC;
CREATE TRIGGER historical_spec BEFORE UPDATE ON analytics.historical_imports FOR EACH ROW EXECUTE FUNCTION analytics.guard_historical_import();
CREATE FUNCTION analytics.lock_import_site(expected_version integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,analytics AS $$
BEGIN
 PERFORM 1 FROM analytics.sites WHERE workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid AND project_id=nullif(current_setting('app.project_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND NOT suspended AND config_version=expected_version FOR SHARE;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION analytics.lock_import_site(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.lock_import_site(integer) TO orbit_analytics_import;
COMMIT;
