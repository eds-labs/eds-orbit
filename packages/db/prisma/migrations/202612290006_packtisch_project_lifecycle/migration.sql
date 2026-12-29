BEGIN;

-- Pack evidence follows the owning project's guarded deletion lifecycle.
DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'PackWorkstation', 'PackDevice', 'PackStationGrant', 'PackPilotRoute',
    'PackTask', 'PackSession', 'PackReceipt'
  ] LOOP
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("workspaceId", "projectId")
       REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE',
      table_name, table_name || '_project_scope_fkey'
    );
  END LOOP;
END $$;

COMMIT;
