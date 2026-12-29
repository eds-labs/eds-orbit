ALTER TABLE "PackTask" ADD COLUMN "priorityDay" VARCHAR(10);
DROP INDEX "PackTask_workspaceId_projectId_warehouseId_status_createdAt_idx";
CREATE INDEX "pack_task_warehouse_priority_idx"
  ON "PackTask"("workspaceId", "projectId", "warehouseId", "status", "priorityDay", "createdAt", "id");
