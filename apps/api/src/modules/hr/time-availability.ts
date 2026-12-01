import { attendedMinutes } from "./time-calculation.ts";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { projectMembership } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { READ } from "./permissions.ts";
import { hrContext } from "./personnel.ts";
const interval = z
  .object({
    userId: z.string().min(1),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
  })
  .strict()
  .refine(
    (i) =>
      Date.parse(i.endsAt) > Date.parse(i.startsAt) &&
      Date.parse(i.endsAt) - Date.parse(i.startsAt) <= 31 * 86400000,
  );
/** Self-only read projection: no notes, reasons, employee records or duplicate writes. */
export async function timeAvailability(
  tx: DbTx,
  caller: Scope,
  raw: { userId: string; startsAt: string; endsAt: string },
) {
  const input = interval.parse(raw);
  if (input.userId !== caller.userId)
    throw new DomainError("HR_SELF_REQUIRED", 403);
  const member = await projectMembership(caller.projectId, caller.userId);
  if (!member?.role || member.workspaceId !== caller.workspaceId)
    throw new DomainError("NOT_FOUND", 404);
  const scope = moduleScope(
    {
      ...caller,
      role: member.role,
      projectRole: member.role,
      moduleRoles: member.moduleRoles,
    },
    "hr",
  );
  authorize(scope, READ);
  await requireModule(tx, scope);
  await hrContext(tx, scope);
  const employee = await tx.workEmployee.findFirst({
    where: { projectId: scope.projectId, userId: scope.userId },
    select: { id: true },
  });
  if (!employee) return { availableMinutes: null };
  const shifts = await tx.workAttendance.findMany({
    where: {
      projectId: scope.projectId,
      userId: scope.userId,
      startsAt: { lt: new Date(input.endsAt) },
      endsAt: { gt: new Date(input.startsAt) },
    },
  });
  return {
    availableMinutes: attendedMinutes(
      Date.parse(input.startsAt),
      Date.parse(input.endsAt),
      shifts,
    ),
  };
}
