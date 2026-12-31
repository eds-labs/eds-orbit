BEGIN;

-- Retain cancelled sessions for audit while allowing a fresh claim of the same pick.
CREATE UNIQUE INDEX "PackSession_retained_task_key"
  ON "PackSession" ("workspaceId", "projectId", "taskId")
  WHERE status <> 'cancelled';
DROP INDEX "PackSession_workspaceId_projectId_taskId_key";
CREATE INDEX "PackSession_workspaceId_projectId_taskId_idx"
  ON "PackSession" ("workspaceId", "projectId", "taskId");

COMMIT;
