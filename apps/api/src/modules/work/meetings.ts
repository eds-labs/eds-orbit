import { notifyMembers } from "../../platform/notifications/members.ts";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import {
  resolveLocalTime,
  isTimeZone,
} from "../../platform/time/zoned-time.ts";
import { scheduleReminder } from "./meeting-reminders.ts";
import {
  membersInput,
  notFound,
  recordId,
  validateMembers,
  userActor,
  fromDate,
} from "./common.ts";
import { createTask } from "./tasks.ts";

const title = z.string().trim().min(1).max(300);
const local = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
const access = z
  .object({
    participantIds: membersInput,
    busyReaderIds: membersInput.default([]),
  })
  .strict();
function instant(value: string, zone: string) {
  try {
    const time = resolveLocalTime(value, zone);
    if (time.kind === "exact") return time.at;
  } catch {}
  throw new DomainError("WORK_LOCAL_TIME_INVALID_OR_AMBIGUOUS", 422);
}
export async function createSeries(tx: DbTx, s: Scope, raw: unknown) {
  const { firstLocal, participantIds, busyReaderIds, ...fields } = access
    .extend({
      title,
      timeZone: z.string().refine(isTimeZone),
      firstLocal: local,
      durationMinutes: z.int().min(1).max(1440),
      agenda: z.string().max(8000).default(""),
      conferenceUrl: z.url({ protocol: /^https$/ }).optional(),
    })
    .parse(raw);
  await validateMembers(s, [...participantIds, ...busyReaderIds]);
  const start = instant(firstLocal, fields.timeZone);
  const nextLocal = new Date(Date.parse(firstLocal + ":00Z") + 7 * 86400000)
    .toISOString()
    .slice(0, 16);
  const series = await tx.workMeetingSeries.create({
    data: {
      ...recordId(s),
      ...fields,
      organizerId: s.userId,
      participantIds: [...new Set([s.userId, ...participantIds])],
      busyReaderIds,
    },
  });
  const sessions = [];
  for (const [ordinal, startsAt] of [
    start,
    instant(nextLocal, fields.timeZone),
  ].entries())
    sessions.push(
      await tx.workMeetingSession.create({
        data: { ...recordId(s), seriesId: series.id, ordinal, startsAt },
      }),
    );
  for (const session of sessions)
    await scheduleReminder(tx, s, session.startsAt);
  const invited = series.participantIds.filter((id) => id !== s.userId);
  if (invited.length)
    await notifyMembers(tx, s, {
      kind: "work_meeting_invited",
      userIds: invited,
      title: "Jour fixe",
      link:
        "/p/" + s.projectId + "/work/collaboration?session=" + sessions[0]!.id,
    });
  return { series, sessions };
}
export async function seriesAccess(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  const row = await tx.workMeetingSeries.findFirst({
    where: { id, projectId: s.projectId, organizerId: s.userId },
  });
  if (!row) throw notFound();
  const input = access.parse(raw);
  await validateMembers(s, [...input.participantIds, ...input.busyReaderIds]);
  return tx.workMeetingSeries.update({
    where: { id },
    data: {
      ...input,
      participantIds: [...new Set([s.userId, ...input.participantIds])],
    },
  });
}
export async function calendar(tx: DbTx, s: Scope) {
  const series = await tx.workMeetingSeries.findMany({
    where: {
      projectId: s.projectId,
      OR: [
        { participantIds: { has: s.userId } },
        { busyReaderIds: { has: s.userId } },
      ],
    },
  });
  const byId = new Map(series.map((row) => [row.id, row]));
  const sessions = await tx.workMeetingSession.findMany({
    where: { projectId: s.projectId, seriesId: { in: [...byId.keys()] } },
    orderBy: { startsAt: "asc" },
  });
  return sessions.map((row) => {
    const group = byId.get(row.seriesId)!;
    const period = {
      startsAt: row.startsAt,
      endsAt: new Date(+row.startsAt + group.durationMinutes * 60000),
    };
    if (!group.participantIds.includes(s.userId)) return period;
    return {
      ...period,
      id: row.id,
      seriesId: group.id,
      title: group.title,
      timeZone: group.timeZone,
      ordinal: row.ordinal,
    };
  });
}
export async function meeting(tx: DbTx, s: Scope, id: string) {
  const session = await tx.workMeetingSession.findFirst({
    where: { id, projectId: s.projectId },
  });
  if (!session) throw notFound();
  const series = await tx.workMeetingSeries.findFirst({
    where: {
      id: session.seriesId,
      projectId: s.projectId,
      participantIds: { has: s.userId },
    },
  });
  if (!series) throw notFound();
  return { series, session };
}
export async function protocol(tx: DbTx, s: Scope, id: string) {
  const { series, session } = await meeting(tx, s, id);
  const previous = await tx.workMeetingSession.findMany({
    where: {
      seriesId: series.id,
      ordinal: { lt: session.ordinal },
      published: true,
    },
    select: { id: true },
  });
  const decisions = await tx.workMeetingDecision.findMany({
    where: { sessionId: session.id },
    orderBy: { id: "asc" },
  });
  const carried = await tx.workMeetingDecision.findMany({
    where: { sessionId: { in: previous.map((x) => x.id) }, closed: false },
  });
  return { series, session, decisions, carried };
}
export async function editMeeting(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  const { series } = await meeting(tx, s, id);
  if (series.organizerId !== s.userId) throw notFound();
  const { startsLocal, ...updates } = z
    .object({
      startsLocal: local.optional(),
      minutes: z.string().max(32000).optional(),
      published: z.boolean().optional(),
    })
    .strict()
    .parse(raw);
  const startsAt = startsLocal
    ? instant(startsLocal, series.timeZone)
    : undefined;
  const session = await tx.workMeetingSession.update({
    where: { id },
    data: { ...updates, startsAt },
  });
  if (startsAt && !session.remindedAt) await scheduleReminder(tx, s, startsAt);
  return session;
}
export async function rsvp(tx: DbTx, s: Scope, id: string, raw: unknown) {
  const { session } = await meeting(tx, s, id);
  const { accept } = z.object({ accept: z.boolean() }).strict().parse(raw);
  const acceptedIds = session.acceptedIds.filter((u) => u !== s.userId),
    declinedIds = session.declinedIds.filter((u) => u !== s.userId);
  (accept ? acceptedIds : declinedIds).push(s.userId);
  return tx.workMeetingSession.update({
    where: { id },
    data: { acceptedIds, declinedIds },
  });
}
export async function addDecision(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await meeting(tx, s, id);
  const input = z
    .object({ title, assigneeUserId: z.string().min(1), dueDate: z.iso.date() })
    .strict()
    .parse(raw);
  await validateMembers(s, [input.assigneeUserId]);
  return tx.workMeetingDecision.create({
    data: {
      ...recordId(s),
      ...input,
      sessionId: id,
      dueDate: new Date(input.dueDate),
    },
  });
}
export async function decide(tx: DbTx, s: Scope, id: string, raw: unknown) {
  const input = z
    .union([
      z.object({ confirmed: z.literal(true) }).strict(),
      z.object({ closed: z.boolean() }).strict(),
    ])
    .parse(raw);
  const point = await tx.workMeetingDecision.findFirst({
    where: { projectId: s.projectId, id },
  });
  if (!point) throw notFound();
  const { session } = await meeting(tx, s, point.sessionId);
  if ("closed" in input)
    return tx.workMeetingDecision.update({
      where: { id },
      data: { closed: input.closed },
    });
  if (point.taskId) return point;
  if (!session.published)
    throw new DomainError("WORK_MINUTES_UNPUBLISHED", 409);
  // scoped() serializes both confirmations. The task and backlink commit together.
  const task = await createTask(
    tx,
    s,
    {
      title: point.title,
      dueDate: fromDate(point.dueDate),
      assigneeUserId: point.assigneeUserId,
    },
    userActor(s),
    "import",
    {
      originPath:
        "/p/" +
        s.projectId +
        "/work/collaboration?session=" +
        session.id +
        "#decision-" +
        id,
    },
  );
  return tx.workMeetingDecision.update({
    where: { id },
    data: { taskId: task.id },
  });
}
export async function calendarIcs(tx: DbTx, s: Scope) {
  const stamp = (v: Date) =>
    v
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
  const escape = (v: string) =>
    v
      .replace(/\\/g, "\\\\")
      .replace(/\r\n|\r|\n/g, "\\n")
      .replace(/[;,]/g, (match) => "\\" + match);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//EDS Labs//Orbit//EN",
  ];
  for (const row of await calendar(tx, s)) {
    if (!("id" in row)) {
      lines.push(
        "BEGIN:VFREEBUSY",
        "DTSTAMP:" + stamp(new Date()),
        "UID:" + stamp(row.startsAt) + "-" + stamp(row.endsAt) + "@busy.orbit",
        "FREEBUSY:" + stamp(row.startsAt) + "/" + stamp(row.endsAt),
        "END:VFREEBUSY",
      );
      continue;
    }
    lines.push(
      "BEGIN:VEVENT",
      "UID:" + row.id + "@orbit",
      "DTSTAMP:" + stamp(new Date()),
      "DTSTART:" + stamp(row.startsAt),
      "DTEND:" + stamp(row.endsAt),
      "SUMMARY:" + escape(row.title!),
      "BEGIN:VALARM",
      "TRIGGER:-PT10M",
      "ACTION:DISPLAY",
      "DESCRIPTION:Meeting",
      "END:VALARM",
      "END:VEVENT",
    );
  }
  return [...lines, "END:VCALENDAR", ""].join("\r\n");
}
