-- Logical module ownership changes preserve physical tables, IDs, foreign keys and FORCE RLS.
-- Corrective measures belong to Quality; a Work task is an optional integration.
ALTER TABLE "WorkQualityMeasure" ALTER COLUMN "taskId" DROP NOT NULL;
ALTER TABLE "WorkQualityMeasure" ADD COLUMN "title" text NOT NULL DEFAULT '',
  ADD COLUMN "assigneeUserId" text, ADD COLUMN "dueDate" date;
-- Keep historical rows unchanged. Existing linked measures still require their Work task completion.
