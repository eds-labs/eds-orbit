import { authDb, scoped } from "../../../../../../packages/db/src/index.ts";
import { actorScope } from "../../tenancy/member-scope.ts";
import { notifyMembers, notificationsEnabled } from "../../notifications/members.ts";
import type { PeriodicTask } from "../../jobs/types.ts";
import { AGENT_DEFINITIONS, AgentDefinition } from "../definitions/schema.ts";
import { agentPlatformEnabled } from "../definitions/flags.ts";

const NOTICE_STATES = ["blocked", "missed", "recovered"];
const NOTICE_BATCH = 32;
const NOTICE_COOLDOWN_MS = 15 * 60_000;

export const scheduleNotices: PeriodicTask = {
  name: "agent-schedule-notices",
  async run(scope) {
    if (!agentPlatformEnabled() || !notificationsEnabled()) return;
    // Run after the planner transaction and dispatch. A failure rolls back only
    // this transaction; a later pass can deliver the still-pending decisions.
    await scoped(scope.workspaceId, scope.projectId, async (tx) => {
      const now = new Date();
      const slots = await tx.agentScheduleSlot.findMany({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          state: { in: NOTICE_STATES },
          noticeSentAt: null,
        },
        orderBy: [{ observedAt: "asc" }, { plannedAt: "asc" }],
        take: NOTICE_BATCH,
      });
      if (!slots.length) return;
      const agents = await tx.entity.findMany({
        where: { ...scopeIds(scope), id: { in: [...new Set(slots.map((slot) => slot.agentId))] }, kind: AGENT_DEFINITIONS },
        select: { id: true, data: true },
      });
      const groups = new Map(slots.map((slot) => [
        `${slot.agentId}:${slot.state}:${slot.reasonCode ?? ""}:${slot.timeZone}`, slot,
      ]));
      for (const first of groups.values()) {
        const fingerprint = {
          ...scopeIds(scope), agentId: first.agentId, state: first.state,
          reasonCode: first.reasonCode, timeZone: first.timeZone,
        };
        // Consolidate batches drained during a large outage. Only decided
        // slots participate and each decision is delivered at most once.
        const recentNotice = await tx.agentScheduleSlot.findFirst({
          where: {
            ...fingerprint,
            noticeSentAt: { gte: new Date(now.getTime() - NOTICE_COOLDOWN_MS) },
          },
          select: { agentId: true },
        });
        if (recentNotice) continue;
        const pending = { ...fingerprint, noticeSentAt: null };
        const definition = AgentDefinition.safeParse(agents.find((agent) => agent.id === first.agentId)?.data);
        const sponsor = definition.success ? definition.data.activation?.sponsorUserId : undefined;
        const actor = sponsor ? await actorScope(scope.workspaceId, scope.projectId, sponsor) : null;
        const userIds = actor?.role === "owner" ? [actor.userId] : await currentOwners(scope);
        if (userIds.length) {
          const title = first.state === "recovered"
            ? "Scheduled agent run recovered"
            : first.state === "missed" ? "Agent schedule missed" : "Agent schedule blocked";
          const batch = await tx.agentScheduleSlot.aggregate({
            where: pending,
            _count: true,
            _min: { plannedAt: true },
            _max: { plannedAt: true },
          });
          const since = batch._min.plannedAt?.toISOString();
          const until = batch._max.plannedAt?.toISOString();
          const when = batch._count === 1 ? since : `${batch._count} slots, ${since} to ${until}`;
          await notifyMembers(tx, scope, {
            kind: "agent_schedule_status",
            userIds,
            title,
            body: `${when} (${first.timeZone})${first.reasonCode ? ` · ${first.reasonCode}` : ""}`,
            link: `/p/${scope.projectId}/agents/${first.agentId}`,
            severity: first.state === "recovered" ? "info" : "attention",
          });
        }
        // Per-slot and per-state delivery is fenced by this same transaction.
        await tx.agentScheduleSlot.updateMany({
          where: pending,
          data: { noticeSentAt: now },
        });
      }
    });
  },
};

function scopeIds(scope: { workspaceId: string; projectId: string }) {
  return { workspaceId: scope.workspaceId, projectId: scope.projectId };
}

async function currentOwners(scope: Parameters<typeof scopeIds>[0]) {
  const members = {
    where: { role: "owner", user: { banned: false } },
    orderBy: { userId: "asc" as const },
    take: 25,
    select: { userId: true },
  };
  const project = await authDb.project.findFirst({
    where: { id: scope.projectId, workspaceId: scope.workspaceId },
    select: {
      kind: true,
      members,
      workspace: { select: { members } },
    },
  });
  if (!project) return [];
  // Workspace owners do not inherit access to another person's space.
  const inherited = project.kind === "personal" ? [] : project.workspace.members;
  return [...new Set([...project.members, ...inherited].map(({ userId }) => userId))].slice(0, 25);
}
