import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  notificationsEnabled,
  notifyMembers,
} from "../../platform/notifications/members.ts";
import type { PeriodicTask } from "../../platform/jobs/types.ts";
import { active as workActive } from "./gate.ts";
import { moduleMembers } from "../../platform/tenancy/module-members.ts";
const workMembers = (s: Scope) => moduleMembers(s, "assets");
export async function remindEquipment(tx: DbTx, s: Scope, now: Date) {
  if (!notificationsEnabled() || !(await workActive(tx, s))) return;
  const users = await workMembers(s);
  for (const row of await tx.workEquipment.findMany({
    where: {
      projectId: s.projectId,
      status: { not: "retired" },
      maintenanceAt: { lte: now },
      remindedAt: null,
    },
    take: 100,
  })) {
    const receivers = users
      .filter((u) => u.userId === row.holderId || u.role === "owner")
      .map((u) => u.userId);
    if (!receivers.length) continue;
    await notifyMembers(tx, s, {
      kind: "work_equipment_due",
      userIds: receivers,
      title: "Equipment maintenance",
      link: `/p/${s.projectId}/assets?equipment=${row.id}`,
    });
    await tx.workEquipment.update({
      where: { id: row.id },
      data: { remindedAt: now },
    });
  }
}
export const equipmentReminders: PeriodicTask = {
  name: "work-equipment-reminders",
  async nextDueAt(tx, s) {
    if (!notificationsEnabled() || !(await workActive(tx, s))) return null;
    const due =
      (
        await tx.workEquipment.findFirst({
          where: {
            projectId: s.projectId,
            status: { not: "retired" },
            maintenanceAt: { not: null },
            remindedAt: null,
          },
          orderBy: { maintenanceAt: "asc" },
        })
      )?.maintenanceAt ?? null;
    // A removed recipient must not leave the project in a hot polling loop.
    return due ? new Date(Math.max(due.getTime(), Date.now() + 60000)) : null;
  },
  async run(s) {
    await scoped(s.workspaceId, s.projectId, (tx) =>
      remindEquipment(tx, s, new Date()),
    );
  },
};
