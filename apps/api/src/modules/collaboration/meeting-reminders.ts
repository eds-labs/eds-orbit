import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  notificationsEnabled,
  notifyMembers,
} from "../../platform/notifications/members.ts";
import type { PeriodicTask } from "../../platform/jobs/types.ts";
import { active as workActive } from "./gate.ts";
const lead = 10 * 60000;
// Move the durable worker wake-up earlier when a new or moved session precedes
// its previous schedule. Updating only the marker preserves project metadata.
export async function scheduleReminder(tx: DbTx, s: Scope, startsAt: Date) {
  if (!notificationsEnabled() || +startsAt < Date.now()) return;
  const due = new Date(Math.max(Date.now(), +startsAt - lead));
  await tx.$executeRaw`UPDATE "Project" SET "workDueAt"=${due}
    WHERE id=${s.projectId}::uuid AND "workDueAt" > ${due}`;
}
async function next(tx: DbTx, s: Scope) {
  if (!notificationsEnabled() || !(await workActive(tx, s))) return null;
  const row = await tx.workMeetingSession.findFirst({
    where: {
      projectId: s.projectId,
      remindedAt: null,
      startsAt: { gt: new Date() },
    },
    orderBy: { startsAt: "asc" },
  });
  return row ? new Date(Math.max(Date.now(), +row.startsAt - lead)) : null;
}
export async function remindMeetings(tx: DbTx, s: Scope, now: Date) {
  if (!notificationsEnabled() || !(await workActive(tx, s))) return;
  const sessions = await tx.workMeetingSession.findMany({
    where: {
      projectId: s.projectId,
      remindedAt: null,
      startsAt: { gte: now, lte: new Date(+now + lead) },
    },
    take: 100,
  });
  for (const session of sessions) {
    const group = await tx.workMeetingSeries.findUniqueOrThrow({
      where: { id: session.seriesId },
    });
    const recipients = group.participantIds.filter(
      (id) => !session.declinedIds.includes(id),
    );
    if (recipients.length)
      await notifyMembers(tx, s, {
        kind: "work_meeting_due",
        userIds: recipients,
        title: "Jour fixe",
        link: "/p/" + s.projectId + "/collaboration?session=" + session.id,
      });
    await tx.workMeetingSession.update({
      where: { id: session.id },
      data: { remindedAt: now },
    });
  }
}
export const meetingReminders: PeriodicTask = {
  name: "work-meeting-reminders",
  nextDueAt: next,
  async run(s) {
    const wakeAt = await scoped(s.workspaceId, s.projectId, async (tx) => {
      await remindMeetings(tx, s, new Date());
      return next(tx, s);
    });
    return wakeAt ? { wakeAt } : undefined;
  },
};
