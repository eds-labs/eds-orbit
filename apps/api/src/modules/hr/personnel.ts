import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  authDb,
  type DbTx,
  type Prisma,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import { isTimeZone } from "../../platform/time/zoned-time.ts";
import { validateModuleMembers } from "../../platform/tenancy/module-members.ts";
const validateMembers = (s: Scope, ids: string[]) =>
  validateModuleMembers(s, "hr", ids);
const text = z.string().trim().min(1).max(500);
const ids = (s: Scope) => ({
  id: randomUUID(),
  workspaceId: s.workspaceId,
  projectId: s.projectId,
});
const json = (v: unknown) => v as Prisma.InputJsonValue;
const fail = (code: string): never => {
  throw new DomainError(code, 409);
};

/** Separate, explicit HR authority; project ownership does not confer it. */
export async function hrContext(tx: DbTx, s: Scope) {
  const admin = !!(await tx.workHrGrant.findFirst({
    where: { projectId: s.projectId, userId: s.userId, active: true },
  }));
  await tx.$executeRaw`SELECT set_config('hr.user',${s.userId},true),set_config('hr.admin',${String(admin)},true)`;
  return admin;
}
async function requireHr(tx: DbTx, s: Scope) {
  if (!(await hrContext(tx, s))) throw new DomainError("HR_REQUIRED", 403);
}
export async function grantHr(tx: DbTx, s: Scope, raw: unknown) {
  const i = z
    .object({ userId: text, active: z.boolean(), confirmed: z.literal(true) })
    .strict()
    .parse(raw);
  // Organization control plane can bootstrap/revoke a named HR custodian,
  // but this action does not return personnel records or grant implicit reads.
  if (
    !(await authDb.workspaceMember.findFirst({
      where: { workspaceId: s.workspaceId, userId: s.userId, role: "owner" },
    }))
  )
    throw new DomainError("ORGANIZATION_OWNER_REQUIRED", 403);
  await validateMembers(s, [i.userId]);
  const row = await tx.workHrGrant.upsert({
    where: { projectId_userId: { projectId: s.projectId, userId: i.userId } },
    create: {
      ...ids(s),
      userId: i.userId,
      active: i.active,
      grantedBy: s.userId,
    },
    update: { active: i.active, grantedBy: s.userId },
  });
  await audit(tx, s, "hr.access.changed", row.id, { active: i.active });
  return { id: row.id, active: row.active };
}
export async function createEmployee(tx: DbTx, s: Scope, raw: unknown) {
  await requireHr(tx, s);
  const i = z
    .object({
      userId: text,
      managerId: text,
      timeZone: z.string().refine(isTimeZone),
      scheduledMinutes: z.number().int().min(1).max(1440),
      personnel: z
        .object({ displayName: text, notes: z.string().max(2000).default("") })
        .strict(),
    })
    .strict()
    .parse(raw);
  if (i.userId === i.managerId) fail("INDEPENDENT_MANAGER_REQUIRED");
  await validateMembers(s, [i.userId, i.managerId]);
  const row = await tx.workEmployee.create({
    data: { ...ids(s), ...i, personnel: json(i.personnel) },
  });
  await audit(tx, s, "hr.employee.created", row.id);
  return row;
}
const instant = z.iso
  .datetime({ offset: true })
  .refine(
    (v) =>
      new Date(v).getUTCSeconds() === 0 &&
      new Date(v).getUTCMilliseconds() === 0,
    "Whole minutes required",
  );
export const shiftInput = z
  .object({
    startsAt: instant,
    endsAt: instant,
    breaks: z
      .array(z.object({ startsAt: instant, endsAt: instant }).strict())
      .max(20),
  })
  .strict();
export function shiftMinutes(raw: unknown) {
  const i = shiftInput.parse(raw);
  const start = Date.parse(i.startsAt),
    end = Date.parse(i.endsAt);
  if (end <= start || end - start > 24 * 60 * 60000)
    fail("SHIFT_INTERVAL_INVALID");
  let previous = start,
    rest = 0;
  for (const b of [...i.breaks].sort(
    (a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt),
  )) {
    const a = Date.parse(b.startsAt),
      z = Date.parse(b.endsAt);
    if (a < start || z > end || z <= a || a < previous)
      fail("BREAK_INTERVAL_INVALID");
    rest += z - a;
    previous = z;
  }
  return (end - start - rest) / 60000;
}
async function overlap(
  tx: DbTx,
  s: Scope,
  userId: string,
  startsAt: Date,
  endsAt: Date,
  exclude?: string,
) {
  if (
    await tx.workAttendance.count({
      where: {
        projectId: s.projectId,
        userId,
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
        ...(exclude ? { id: { not: exclude } } : {}),
      },
    })
  )
    fail("ATTENDANCE_OVERLAP");
}
export async function recordAttendance(tx: DbTx, s: Scope, raw: unknown) {
  await hrContext(tx, s);
  const i = shiftInput.parse(raw);
  const employee = await tx.workEmployee.findFirst({
    where: { projectId: s.projectId, userId: s.userId },
  });
  if (!employee) throw new DomainError("EMPLOYEE_REQUIRED", 403);
  const minutes = shiftMinutes(i);
  const startsAt = new Date(i.startsAt),
    endsAt = new Date(i.endsAt);
  if (endsAt.getTime() > Date.now()) fail("SHIFT_NOT_COMPLETED");
  await overlap(tx, s, s.userId, startsAt, endsAt);
  const row = await tx.workAttendance.create({
    data: {
      ...ids(s),
      employeeId: employee.id,
      userId: s.userId,
      managerId: employee.managerId,
      startsAt,
      endsAt,
      breaks: json(i.breaks),
      minutes,
      scheduledMinutes: employee.scheduledMinutes,
    },
  });
  await audit(tx, s, "hr.attendance.recorded", row.id);
  return row;
}
export async function requestCorrection(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await hrContext(tx, s);
  const i = z
    .object({
      expectedVersion: z.number().int().positive(),
      shift: shiftInput,
      reason: text,
    })
    .strict()
    .parse(raw);
  const row = await tx.workAttendance.findFirst({
    where: { projectId: s.projectId, id, userId: s.userId },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (row.version !== i.expectedVersion) fail("VERSION_CONFLICT");
  const minutes = shiftMinutes(i.shift);
  if (Date.parse(i.shift.endsAt) > Date.now()) fail("SHIFT_NOT_COMPLETED");
  if (
    await tx.workTimeCorrection.findFirst({
      where: { projectId: s.projectId, attendanceId: id, state: "pending" },
    })
  )
    fail("CORRECTION_PENDING");
  const result = await tx.workTimeCorrection.create({
    data: {
      ...ids(s),
      attendanceId: id,
      userId: s.userId,
      managerId: row.managerId,
      expectedVersion: row.version,
      before: json({
        startsAt: row.startsAt.toISOString(),
        endsAt: row.endsAt.toISOString(),
        breaks: row.breaks,
        minutes: row.minutes,
      }),
      after: json({ ...i.shift, minutes }),
      reason: i.reason,
    },
  });
  await audit(tx, s, "hr.correction.requested", result.id, {
    attendanceId: id,
  });
  return result;
}
export async function decideCorrection(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  const admin = await hrContext(tx, s);
  const { approve } = z.object({ approve: z.boolean() }).strict().parse(raw);
  const row = await tx.workTimeCorrection.findFirst({
    where: { projectId: s.projectId, id },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (row.userId === s.userId || (!admin && row.managerId !== s.userId))
    throw new DomainError("HR_APPROVER_REQUIRED", 403);
  const target = approve ? "approved" : "rejected";
  if (row.state !== "pending") {
    if (row.state !== target) fail("DECISION_CONFLICT");
    return row;
  }
  if (approve) {
    const after = row.after as {
      startsAt: string;
      endsAt: string;
      breaks: unknown;
      minutes: number;
    };
    await overlap(
      tx,
      s,
      row.userId,
      new Date(after.startsAt),
      new Date(after.endsAt),
      row.attendanceId,
    );
    const changed = await tx.workAttendance.updateMany({
      where: {
        projectId: s.projectId,
        id: row.attendanceId,
        version: row.expectedVersion,
      },
      data: {
        startsAt: new Date(after.startsAt),
        endsAt: new Date(after.endsAt),
        breaks: json(after.breaks),
        minutes: after.minutes,
        version: { increment: 1 },
      },
    });
    if (changed.count !== 1) fail("VERSION_CONFLICT");
  }
  const decided = await tx.workTimeCorrection.update({
    where: { id },
    data: { state: target, decidedBy: s.userId, decidedAt: new Date() },
  });
  await audit(tx, s, "hr.correction.decided", id, { state: target });
  return decided;
}
export async function requestAbsence(tx: DbTx, s: Scope, raw: unknown) {
  await hrContext(tx, s);
  const i = z
    .object({
      startsOn: z.iso.date(),
      endsOn: z.iso.date(),
      reason: text,
      shareAvailability: z.boolean(),
    })
    .strict()
    .parse(raw);
  if (i.endsOn < i.startsOn) fail("ABSENCE_INTERVAL_INVALID");
  const employee = await tx.workEmployee.findFirst({
    where: { projectId: s.projectId, userId: s.userId },
  });
  if (!employee) throw new DomainError("EMPLOYEE_REQUIRED", 403);
  return tx.workAbsence.create({
    data: {
      ...ids(s),
      ...i,
      employeeId: employee.id,
      userId: s.userId,
      managerId: employee.managerId,
      startsOn: new Date(i.startsOn),
      endsOn: new Date(i.endsOn),
    },
  });
}
export async function decideAbsence(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  const admin = await hrContext(tx, s);
  const { approve } = z.object({ approve: z.boolean() }).strict().parse(raw);
  const row = await tx.workAbsence.findFirst({
    where: { projectId: s.projectId, id },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (row.userId === s.userId || (!admin && row.managerId !== s.userId))
    throw new DomainError("HR_APPROVER_REQUIRED", 403);
  if (row.state !== "pending") return row;
  const result = await tx.workAbsence.update({
    where: { id },
    data: { state: approve ? "approved" : "rejected", decidedBy: s.userId },
  });
  await audit(tx, s, "hr.absence.decided", id, { state: result.state });
  return result;
}
export async function personnelOverview(tx: DbTx, s: Scope) {
  const admin = await hrContext(tx, s);
  const where = { projectId: s.projectId };
  return {
    admin,
    employees: await tx.workEmployee.findMany({ where }),
    attendance: (
      await tx.workAttendance.findMany({
        where,
        orderBy: { startsAt: "desc" },
        take: 200,
      })
    ).map((a) => ({ ...a, overtimeMinutes: a.minutes - a.scheduledMinutes })),
    corrections: await tx.workTimeCorrection.findMany({ where, take: 200 }),
    absences: await tx.workAbsence.findMany({ where, take: 200 }),
  };
}
