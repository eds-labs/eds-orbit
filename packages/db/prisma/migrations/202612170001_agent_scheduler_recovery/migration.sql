ALTER TABLE "Project" ADD COLUMN "scheduleResumedAt" TIMESTAMPTZ(3);

-- Record eligibility boundaries for resumes and project timezone edits.
-- The old timezone must not be reinterpreted during a catch-up. The existing
-- Project trigger wakes the pump in the same committed write.
CREATE FUNCTION mark_agent_schedule_resume() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.paused AND NOT NEW.paused) OR OLD.timezone IS DISTINCT FROM NEW.timezone THEN
    NEW."scheduleResumedAt" := statement_timestamp();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER agent_schedule_mark_resume BEFORE UPDATE OF paused, timezone ON "Project"
  FOR EACH ROW EXECUTE FUNCTION mark_agent_schedule_resume();

-- Entitlement changes must wake a project even if the worker has no slot due.
CREATE FUNCTION wake_projects_for_agent_entitlement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "Project" SET "workDueAt" = statement_timestamp()
    WHERE "workspaceId" = COALESCE(NEW."workspaceId", OLD."workspaceId")
      AND "workDueAt" > statement_timestamp();
  RETURN NULL;
END $$;
CREATE TRIGGER agent_schedule_entitlement_changed
  AFTER INSERT OR UPDATE OR DELETE ON "OrganizationEntitlement"
  FOR EACH ROW EXECUTE FUNCTION wake_projects_for_agent_entitlement();

CREATE TABLE "AgentScheduleSlot" (
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "agentId" UUID NOT NULL,
  "plannedAt" TIMESTAMPTZ(3) NOT NULL,
  "timeZone" TEXT NOT NULL,
  "activationVersion" INTEGER NOT NULL,
  state TEXT NOT NULL,
  "reasonCode" TEXT,
  "observedAt" TIMESTAMPTZ(3) NOT NULL,
  "workOrderId" UUID,
  "nextRetryAt" TIMESTAMPTZ(3),
  "noticeSentAt" TIMESTAMPTZ(3),
  PRIMARY KEY ("projectId", "agentId", "plannedAt"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project"("workspaceId", id) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "agentId") REFERENCES "Entity"("workspaceId", "projectId", id) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "workOrderId") REFERENCES "AgentWorkOrder"("workspaceId", "projectId", id) ON DELETE SET NULL ("workOrderId"),
  CHECK (state IN ('queued', 'recovered', 'blocked', 'missed', 'skipped')),
  CHECK ("nextRetryAt" IS NULL OR state = 'blocked'),
  CHECK ("activationVersion" > 0),
  CHECK (char_length("timeZone") BETWEEN 1 AND 100),
  CHECK ("reasonCode" IS NULL OR "reasonCode" ~ '^[A-Z][A-Z0-9_]{0,99}$')
);
CREATE INDEX "AgentScheduleSlot_projectId_agentId_state_plannedAt_idx"
  ON "AgentScheduleSlot"("projectId", "agentId", state, "plannedAt");
CREATE INDEX "AgentScheduleSlot_workspaceId_projectId_workOrderId_idx"
  ON "AgentScheduleSlot"("workspaceId", "projectId", "workOrderId");
CREATE INDEX "AgentScheduleSlot_unsent_idx"
  ON "AgentScheduleSlot"("projectId", "observedAt")
  WHERE "noticeSentAt" IS NULL AND state IN ('blocked', 'missed', 'recovered');
CREATE INDEX "AgentScheduleSlot_retry_due_idx"
  ON "AgentScheduleSlot"("projectId", "nextRetryAt", "agentId")
  WHERE "nextRetryAt" IS NOT NULL;

CREATE TABLE "AgentScheduleCursor" (
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "agentId" UUID NOT NULL,
  "activationVersion" INTEGER NOT NULL,
  "evaluatedThrough" TIMESTAMPTZ(3) NOT NULL,
  "bootstrapAt" TIMESTAMPTZ(3),
  "lastSuccessfulSweepAt" TIMESTAMPTZ(3),
  "reasonCode" TEXT,
  PRIMARY KEY ("projectId", "agentId"),
  UNIQUE ("workspaceId", "projectId", "agentId"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project"("workspaceId", id) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "agentId") REFERENCES "Entity"("workspaceId", "projectId", id) ON DELETE CASCADE ON UPDATE CASCADE,
  CHECK ("activationVersion" >= 0),
  CHECK ("reasonCode" IS NULL OR "reasonCode" ~ '^[A-Z][A-Z0-9_]{0,99}$')
);

ALTER TABLE "AgentScheduleSlot" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AgentScheduleSlot" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "AgentScheduleSlot"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);

ALTER TABLE "AgentScheduleCursor" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AgentScheduleCursor" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_scope ON "AgentScheduleCursor"
  USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid);
