import { registeredTimeAvailability } from "../../platform/modules/contributions.ts";
import { z } from "zod";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { assertVersion, notFound, recordId } from "./common.ts";
import { workAudience } from "./personal-tasks.ts";
import { loadTask } from "./tasks.ts";

const minutes = z
  .int()
  .min(0)
  .max(24 * 60);
async function visibleTask(tx: DbTx, s: Scope, id: string) {
  await workAudience(tx, s);
  return loadTask(tx, s, id);
}
export async function startTimer(tx: DbTx, s: Scope, taskId: string) {
  await visibleTask(tx, s, taskId);
  const row = {
    ...recordId(s),
    taskId,
    userId: s.userId,
    startsAt: new Date(),
  };
  await tx.workTimeEntry.createMany({ data: [row], skipDuplicates: true });
  const active = await tx.workTimeEntry.findFirst({
    where: { projectId: s.projectId, userId: s.userId, taskId, minutes: null },
  });
  if (!active) throw new DomainError("WORK_TIMER_ALREADY_RUNNING", 409);
  return active;
}
export async function manualTime(
  tx: DbTx,
  s: Scope,
  taskId: string,
  raw: unknown,
) {
  await visibleTask(tx, s, taskId);
  const input = z
    .object({
      startsAt: z.iso.datetime(),
      minutes,
      billable: z.boolean().default(true),
    })
    .strict()
    .parse(raw);
  return tx.workTimeEntry.create({
    data: { ...recordId(s), ...input, taskId, userId: s.userId },
  });
}
export async function changeTime(
  tx: DbTx,
  s: Scope,
  id: string,
  action: "stop" | "correct" | "approve",
  raw: unknown,
) {
  const row = await tx.workTimeEntry.findFirst({
    where: {
      id,
      projectId: s.projectId,
      ...(action === "approve" ? {} : { userId: s.userId }),
    },
  });
  if (!row) throw notFound();
  await visibleTask(tx, s, row.taskId);
  const now = new Date();
  const version = z.object({ expectedVersion: z.int().positive() });
  const input =
    action === "correct"
      ? version
          .extend({ minutes, reason: z.string().trim().min(1).max(500) })
          .strict()
          .parse(raw)
      : version.strict().parse(raw);
  assertVersion(row, input.expectedVersion);
  if (action === "stop" ? row.minutes !== null : row.minutes === null)
    throw new DomainError("WORK_TIME_STATE", 409);
  const duration =
    action === "stop"
      ? Math.max(0, Math.floor((+now - +row.startsAt) / 60000))
      : "minutes" in input
        ? minutes.parse(input.minutes)
        : row.minutes;
  const change = {
    at: now.toISOString(),
    by: s.userId,
    action,
    previous: row.minutes,
    minutes: duration,
    previousApproval: row.approvedAt?.toISOString() ?? null,
    ...("reason" in input ? { reason: input.reason } : {}),
  };
  return tx.workTimeEntry.update({
    where: { id },
    data: {
      minutes: duration,
      version: { increment: 1 },
      approvedBy: action === "approve" ? s.userId : null,
      approvedAt: action === "approve" ? now : null,
      history: [
        ...(row.history as Prisma.InputJsonValue[]),
        change,
      ] as Prisma.InputJsonArray,
    },
  });
}
export async function taskTimes(tx: DbTx, s: Scope, id: string) {
  await visibleTask(tx, s, id);
  return tx.workTimeEntry.findMany({
    where: {
      projectId: s.projectId,
      taskId: id,
      ...(s.role === "owner" ? {} : { userId: s.userId }),
    },
    orderBy: { startsAt: "desc" },
  });
}
export async function timeExport(tx: DbTx, s: Scope) {
  await workAudience(tx, s);
  // Join through the Work audience policy, including when a team membership changed after approval.
  const rows = await tx.$queryRaw<
    {
      id: string;
      taskId: string;
      number: number;
      minutes: number;
      startsAt: Date;
      billable: boolean;
    }[]
  >`
    SELECT e.id,e."taskId",t.number,e.minutes,e."startsAt",e.billable
    FROM "WorkTimeEntry" e JOIN "WorkTask" t ON t."projectId"=e."projectId" AND t.id=e."taskId"
    WHERE e."projectId"=${s.projectId}::uuid AND e."approvedAt" IS NOT NULL
      AND (${s.role === "owner"} OR e."userId"=${s.userId}) ORDER BY e."startsAt",e.id`;
  return [
    "entry_id,task_id,task_number,start_utc,approved_minutes,billable",
    ...rows.map((r) =>
      [
        r.id,
        r.taskId,
        r.number,
        r.startsAt.toISOString(),
        r.minutes,
        r.billable,
      ].join(","),
    ),
    "",
  ].join("\r\n");
}

/** Work records allocate time; they never create or approve HR attendance. */
export async function reconcileTime(tx: DbTx, s: Scope, raw: unknown) {
  const query = z
    .object({
      startsAt: z.iso.datetime({ offset: true }),
      endsAt: z.iso.datetime({ offset: true }),
    })
    .strict()
    .refine(
      (i) =>
        Date.parse(i.endsAt) > Date.parse(i.startsAt) &&
        Date.parse(i.endsAt) - Date.parse(i.startsAt) <= 31 * 86400000,
    )
    .parse(raw);
  await workAudience(tx, s);
  const start = Date.parse(query.startsAt),
    end = Date.parse(query.endsAt);
  const visible = await tx.workTask.findMany({
    where: { projectId: s.projectId },
    select: { id: true },
  });
  const rows = await tx.workTimeEntry.findMany({
    where: {
      projectId: s.projectId,
      taskId: { in: visible.map((t) => t.id) },
      userId: s.userId,
      startsAt: { lt: new Date(end) },
      minutes: { not: null },
    },
    orderBy: { startsAt: "asc" },
  });
  const allocations = rows
    .map((row) => ({
      start: Math.max(start, +row.startsAt),
      end: Math.min(end, +row.startsAt + row.minutes! * 60000),
    }))
    .filter((row) => row.end > row.start);
  const allocatedMinutes = allocations.reduce(
    (sum, row) => sum + (row.end - row.start) / 60000,
    0,
  );
  let availableMinutes: number | null = null;
  const provider = registeredTimeAvailability("hr");
  if (provider) {
    try {
      availableMinutes = (await provider(tx, s, { ...query, userId: s.userId }))
        .availableMinutes;
    } catch (error) {
      if (!(error instanceof DomainError && [403, 404].includes(error.status)))
        throw error;
    }
  }
  let furthest = 0,
    overlappingAllocations = false;
  for (const row of allocations) {
    if (row.start < furthest) overlappingAllocations = true;
    furthest = Math.max(furthest, row.end);
  }
  return {
    kind: "project-allocation" as const,
    allocatedMinutes,
    availableMinutes,
    overlappingAllocations,
    exceedsAttendance:
      availableMinutes === null ? null : allocatedMinutes > availableMinutes,
    attendanceStatus: availableMinutes === null ? "unavailable" : "available",
  };
}
