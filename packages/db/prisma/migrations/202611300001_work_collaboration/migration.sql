CREATE TABLE "WorkMeetingSeries" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "title" text NOT NULL,
  "timeZone" text NOT NULL,
  "durationMinutes" integer NOT NULL,
  "organizerId" text NOT NULL,
  "participantIds" text[] NOT NULL,
  "busyReaderIds" text[] NOT NULL,
  "agenda" text NOT NULL,
  "conferenceUrl" text,
  UNIQUE ("projectId","id")
);
CREATE TABLE "WorkMeetingSession" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "seriesId" uuid NOT NULL,
  "ordinal" integer NOT NULL,
  "startsAt" timestamptz(3) NOT NULL,
  "acceptedIds" text[] NOT NULL DEFAULT '{}',
  "declinedIds" text[] NOT NULL DEFAULT '{}',
  "minutes" text NOT NULL DEFAULT '',
  "published" boolean NOT NULL DEFAULT false,
  UNIQUE ("projectId","seriesId","ordinal"),
  UNIQUE ("projectId","id")
);
CREATE TABLE "WorkMeetingDecision" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "sessionId" uuid NOT NULL,
  "title" text NOT NULL,
  "assigneeUserId" text NOT NULL,
  "dueDate" date NOT NULL,
  "closed" boolean NOT NULL DEFAULT false,
  "taskId" uuid UNIQUE,
  UNIQUE ("projectId","id")
);
CREATE INDEX ON "WorkMeetingDecision" ("projectId","sessionId");
CREATE TABLE "WorkChatRoom" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "kind" text NOT NULL,
  "title" text NOT NULL,
  "creatorId" text NOT NULL,
  "memberIds" text[] NOT NULL,
  "parentId" uuid,
  "parentMessageId" uuid,
  UNIQUE ("projectId","id")
);
CREATE INDEX ON "WorkChatRoom" ("projectId","parentId");
CREATE TABLE "WorkChatMessage" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "roomId" uuid NOT NULL,
  "sequence" integer NOT NULL,
  "authorId" text NOT NULL,
  "body" text NOT NULL,
  "mentionIds" text[] NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "taskId" uuid UNIQUE,
  UNIQUE ("projectId","roomId","sequence"),
  UNIQUE ("projectId","id")
);
CREATE TABLE "WorkTimeEntry" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "taskId" uuid NOT NULL,
  "userId" text NOT NULL,
  "startsAt" timestamptz(3) NOT NULL,
  "minutes" integer,
  "approvedBy" text,
  "approvedAt" timestamptz(3),
  "version" integer NOT NULL DEFAULT 1,
  "billable" boolean NOT NULL DEFAULT true,
  "history" jsonb NOT NULL DEFAULT '[]',
  UNIQUE ("projectId","id")
);
CREATE INDEX ON "WorkTimeEntry" ("projectId","taskId");
CREATE TABLE "WorkMailIntake" (
  "id" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "mailboxId" uuid NOT NULL,
  "bindingId" uuid NOT NULL,
  "ruleVersion" integer NOT NULL,
  "eventKey" text NOT NULL,
  "requestedBy" text NOT NULL,
  "title" text NOT NULL,
  "runId" uuid UNIQUE,
  "state" text NOT NULL,
  "taskId" uuid UNIQUE,
  UNIQUE ("projectId","mailboxId","ruleVersion","eventKey"),
  UNIQUE ("projectId","id")
);
ALTER TABLE "WorkMeetingSeries" ADD FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE;
ALTER TABLE "WorkMeetingSeries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkMeetingSeries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkMeetingSeries" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
ALTER TABLE "WorkMeetingSession" ADD FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE;
ALTER TABLE "WorkMeetingSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkMeetingSession" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkMeetingSession" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
ALTER TABLE "WorkMeetingDecision" ADD FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE;
ALTER TABLE "WorkMeetingDecision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkMeetingDecision" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkMeetingDecision" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
ALTER TABLE "WorkChatRoom" ADD FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE;
ALTER TABLE "WorkChatRoom" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkChatRoom" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkChatRoom" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
ALTER TABLE "WorkChatMessage" ADD FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE;
ALTER TABLE "WorkChatMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkChatMessage" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkChatMessage" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
ALTER TABLE "WorkTimeEntry" ADD FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE;
ALTER TABLE "WorkTimeEntry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkTimeEntry" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkTimeEntry" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
ALTER TABLE "WorkMailIntake" ADD FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE;
ALTER TABLE "WorkMailIntake" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkMailIntake" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkMailIntake" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
ALTER TABLE "WorkMeetingSession" ADD FOREIGN KEY ("projectId","seriesId") REFERENCES "WorkMeetingSeries" ("projectId",id);
ALTER TABLE "WorkMeetingDecision" ADD FOREIGN KEY ("projectId","sessionId") REFERENCES "WorkMeetingSession" ("projectId",id);
ALTER TABLE "WorkChatRoom" ADD FOREIGN KEY ("projectId","parentId") REFERENCES "WorkChatRoom" ("projectId",id);
ALTER TABLE "WorkChatRoom" ADD FOREIGN KEY ("projectId","parentMessageId") REFERENCES "WorkChatMessage" ("projectId",id);
ALTER TABLE "WorkChatMessage" ADD FOREIGN KEY ("projectId","roomId") REFERENCES "WorkChatRoom" ("projectId",id);
ALTER TABLE "WorkMailIntake" ADD FOREIGN KEY ("projectId","mailboxId") REFERENCES "WebmailMailbox" ("projectId",id) ON DELETE CASCADE;
ALTER TABLE "WorkMeetingDecision" ADD FOREIGN KEY ("projectId","taskId") REFERENCES "WorkTask" ("projectId",id);
ALTER TABLE "WorkChatMessage" ADD FOREIGN KEY ("projectId","taskId") REFERENCES "WorkTask" ("projectId",id);
ALTER TABLE "WorkMailIntake" ADD FOREIGN KEY ("projectId","taskId") REFERENCES "WorkTask" ("projectId",id);
ALTER TABLE "WorkTimeEntry" ADD FOREIGN KEY ("projectId","taskId") REFERENCES "WorkTask" ("projectId",id);
CREATE UNIQUE INDEX "WorkTimeEntry_running_user" ON "WorkTimeEntry" ("userId") WHERE minutes IS NULL;
ALTER TABLE "WorkTimeEntry" ADD CHECK (minutes IS NULL OR minutes >= 0);


-- Counts match the project-wide Work overview. Keep only anonymous changes in
-- membership of its open set, including deletions and workflow reclassification.
ALTER TABLE "Project" ADD COLUMN "workCountsSince" timestamptz(3) NOT NULL DEFAULT now();
CREATE TABLE "WorkCountChange" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL,
 at timestamptz(3) NOT NULL DEFAULT now(), delta integer NOT NULL CHECK (delta IN (-1,1)),
 FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE
);
CREATE INDEX ON "WorkCountChange" ("projectId",at);
ALTER TABLE "WorkCountChange" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkCountChange" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkCountChange" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE FUNCTION work_open_count_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE was_open integer := 0; is_open integer := 0; pid uuid; wid uuid;
BEGIN
 IF TG_OP <> 'INSERT' THEN
   was_open := (OLD.visibility='project' AND OLD."archivedAt" IS NULL AND OLD."statusCategory" IN ('backlog','todo','in_progress','blocked','in_review'))::integer;
   pid := OLD."projectId"; wid := OLD."workspaceId";
 END IF;
 IF TG_OP <> 'DELETE' THEN
   is_open := (NEW.visibility='project' AND NEW."archivedAt" IS NULL AND NEW."statusCategory" IN ('backlog','todo','in_progress','blocked','in_review'))::integer;
   pid := NEW."projectId"; wid := NEW."workspaceId";
 END IF;
 IF was_open <> is_open AND EXISTS (SELECT 1 FROM "Project" WHERE id=pid) THEN
   INSERT INTO "WorkCountChange" ("workspaceId","projectId",delta,at) VALUES (wid,pid,is_open-was_open,clock_timestamp());
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER work_open_count AFTER INSERT OR DELETE OR UPDATE OF visibility,"archivedAt","statusCategory" ON "WorkTask" FOR EACH ROW EXECUTE FUNCTION work_open_count_change();

ALTER TABLE "WebmailMailbox" ADD COLUMN "workRuleBindingId" uuid, ADD COLUMN "workRuleOwner" text, ADD COLUMN "workRuleVersion" integer NOT NULL DEFAULT 0, ADD COLUMN "workRuleSince" timestamptz(3);
ALTER TABLE "WorkTask" ADD COLUMN "originPath" text;
ALTER TABLE "WorkMeetingSession" ADD COLUMN "remindedAt" timestamptz(3);
CREATE INDEX ON "WorkMeetingSession" ("projectId","startsAt") WHERE "remindedAt" IS NULL;
