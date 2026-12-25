ALTER TABLE public."Project" ADD COLUMN "archivedAt" timestamptz(3);
ALTER TABLE public."Project" ADD CONSTRAINT project_archived_requires_pause
  CHECK ("archivedAt" IS NULL OR paused);

-- The control-plane role already owns project deletion. Permit a scoped check
-- for deletion blockers without giving that role access to financial or file rows.
CREATE FUNCTION public.orbit_project_deletion_blocker() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH scope AS (
    SELECT nullif(current_setting('app.workspace_id', true), '')::uuid AS workspace_id,
           nullif(current_setting('app.project_id', true), '')::uuid AS project_id
  )
  SELECT CASE
    WHEN EXISTS (
      SELECT 1 FROM public."FinanceJournalEntry" e, scope s
      WHERE e."workspaceId" = s.workspace_id AND e."projectId" = s.project_id
    ) OR EXISTS (
      SELECT 1 FROM public."FinanceIssuedInvoice" i, scope s
      WHERE i."workspaceId" = s.workspace_id AND i."projectId" = s.project_id
    ) THEN 'PROJECT_HAS_POSTED_FINANCE'
    WHEN EXISTS (
      SELECT 1 FROM public."File" f, scope s
      WHERE f."workspaceId" = s.workspace_id AND f."projectId" = s.project_id
      AND f."retainUntil" > now()
    ) THEN 'PROJECT_HAS_PROTECTED_FILES'
  END;
$$;
REVOKE ALL ON FUNCTION public.orbit_project_deletion_blocker() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.orbit_project_deletion_blocker() TO orbit_auth;


-- Object cleanup survives the project cascade and worker restarts. No FK
-- points to the project. Database-backed files already cascade in PostgreSQL.
CREATE TABLE public."DeletedProjectObject" (
  key text PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "storageTarget" text NOT NULL,
  "nextAttemptAt" timestamptz(3) NOT NULL DEFAULT now(),
  CHECK (key LIKE ('projects/' || "projectId"::text || '/%'))
);
CREATE INDEX "DeletedProjectObject_nextAttemptAt_idx"
  ON public."DeletedProjectObject" ("nextAttemptAt");

CREATE FUNCTION public.orbit_queue_deleted_project_objects(storage_target text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  workspace_id uuid := nullif(current_setting('app.workspace_id', true), '')::uuid;
  project_id uuid := nullif(current_setting('app.project_id', true), '')::uuid;
BEGIN
  IF storage_target IS NULL THEN
    RETURN NOT EXISTS (
      SELECT 1 FROM public."File" f
      WHERE f."workspaceId" = workspace_id AND f."projectId" = project_id
        AND NOT EXISTS (
          SELECT 1 FROM public."FileBlob" b WHERE b.key = f.key
            AND b."workspaceId" = workspace_id AND b."projectId" = project_id
        )
    );
  END IF;

  INSERT INTO public."DeletedProjectObject"(key, "workspaceId", "projectId", "storageTarget")
    SELECT f.key, workspace_id, project_id, storage_target FROM public."File" f
    WHERE f."workspaceId" = workspace_id AND f."projectId" = project_id
      AND NOT EXISTS (
        SELECT 1 FROM public."FileBlob" b WHERE b.key = f.key
          AND b."workspaceId" = workspace_id AND b."projectId" = project_id
      );
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.orbit_queue_deleted_project_objects(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.orbit_queue_deleted_project_objects(text) TO orbit_auth;
