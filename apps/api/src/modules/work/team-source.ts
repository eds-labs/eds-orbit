import { scoped } from "../../../../../packages/db/src/index.ts";
import type { TeamSource } from "../../platform/analytics/team-report.ts";
import { workAudience } from "./personal-tasks.ts";
import { listTasks, OPEN } from "./queries.ts";
import { taskPath } from "./common.ts";
import { WORK_READ } from "./permissions.ts";

export const workTeamSource: TeamSource = {
  permission: WORK_READ,
  search: (s, q) =>
    scoped(s.workspaceId, s.projectId, async (tx) => {
      await workAudience(tx, s);
      const { items } = await listTasks(tx, s, { q, limit: 30 });
      return items.map((row) => ({
        source: "Work",
        id: row.id,
        title: row.title,
        preview: "#" + row.number + " · " + row.status,
        updatedAt: row.updatedAt,
        href: taskPath(s.projectId, row.id),
      }));
    }),
  async metric(tx, s, day) {
    const cutoff = new Date(
      Math.min(Date.now(), Date.parse(day) + 86400000 - 1),
    );
    const project = await tx.project.findUniqueOrThrow({
      where: { id: s.projectId },
      select: { workCountsSince: true, createdAt: true },
    });
    const eligible =
      +cutoff >= +project.workCountsSince || +cutoff < +project.createdAt;
    const current = await tx.workTask.count({
      where: {
        projectId: s.projectId,
        visibility: "project",
        statusCategory: { in: OPEN },
        archivedAt: null,
      },
    });
    const delta = await tx.workCountChange.aggregate({
      where: { projectId: s.projectId, at: { gt: cutoff } },
      _sum: { delta: true },
    });
    return {
      source: "Work",
      value: eligible ? String(current - (delta._sum.delta ?? 0)) : null,
      unit: "tasks",
      formula: "Unarchived project tasks: " + OPEN.join(", "),
      dataThrough: eligible ? cutoff.toISOString() : null,
      timezone: "UTC",
      href: "/p/" + s.projectId + "/work",
    };
  },
};
