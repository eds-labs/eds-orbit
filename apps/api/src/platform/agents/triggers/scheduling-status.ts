import { readWorkOrderDelivery } from "../work-orders/progress.ts";
import { Prisma, type DbTx } from "../../../../../../packages/db/src/index.ts";
import {
  agentSchedulingView,
  agentSlotState,
  type AgentSchedulingStatus,
} from "../../../../../../packages/schemas/src/agent-scheduling.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import { entitlementsFor, entitled } from "../../entitlements/entitlements.ts";
import { AgentDefinition } from "../definitions/schema.ts";
import { maySeeAgent, type agentView } from "../definitions/service.ts";
import { agentAutomationEnabled } from "../definitions/flags.ts";
import { AGENT_WORK_QUEUE, agentTestCapacity } from "../work-orders/service.ts";
import { staticScheduleBlocker } from "./schedule-guards.ts";
import { effectiveScheduleRecovery, plannedScheduleSlots } from "./schedule-policy.ts";

type VisibleAgent = Pick<ReturnType<typeof agentView>, "id" | "active" | "status" | "activation">;
type Cursor = {
  activationVersion: number;
  evaluatedThrough: Date;
  lastSuccessfulSweepAt: Date | null;
  reasonCode: string | null;
};

const DAY = 86_400_000;
const SCHEDULER_WARNING_MS = 15 * 60_000;
const iso = (value: Date | null | undefined) => value?.toISOString() ?? null;
const projectKey = (scope: Scope) => ({ workspaceId: scope.workspaceId, projectId: scope.projectId });

/** Status and due lag use committed scheduler evidence. This read path runs in the API
 * and remains available while the worker is down. Its callers supply authorized agents. */
export async function visibleScheduleStatuses(
  tx: DbTx,
  scope: Scope,
  agents: readonly VisibleAgent[],
  at = new Date(),
): Promise<Map<string, AgentSchedulingStatus>> {
  if (!agents.length) return new Map();
  const project = await tx.project.findUniqueOrThrow({
    where: { id: scope.projectId },
    select: { paused: true, timezone: true, scheduleResumedAt: true },
  });
  const [entitlements, cursors] = await Promise.all([
    entitlementsFor(scope.workspaceId),
    tx.agentScheduleCursor.findMany({
      where: { ...projectKey(scope), agentId: { in: agents.map((agent) => agent.id) } },
      select: {
        agentId: true, activationVersion: true, evaluatedThrough: true, lastSuccessfulSweepAt: true, reasonCode: true,
      },
    }),
  ]);
  const byAgent = new Map(cursors.map((cursor) => [cursor.agentId, cursor]));
  return new Map(agents.map((agent) => [
    agent.id, scheduleStatus(agent, project, entitlements, byAgent.get(agent.id), at),
  ]));
}

function scheduleStatus(
  agent: VisibleAgent,
  project: { paused: boolean; timezone: string; scheduleResumedAt: Date | null },
  entitlements: Awaited<ReturnType<typeof entitlementsFor>>,
  cursor: Cursor | undefined,
  at: Date,
): AgentSchedulingStatus {
  const { active, activation, status } = agent;
  const evidence = cursor?.activationVersion === activation?.version ? cursor : undefined;
  const base = {
    timeZone: project.timezone,
    nextSlotAt: null,
    overdueSince: null,
    lastSuccessfulSweepAt: iso(evidence?.lastSuccessfulSweepAt),
  };
  if (!active || !activation || status === "disabled")
    return { ...base, state: "disabled", reasonCode: "AGENT_NOT_ACTIVE" };
  const schedules = active.triggers.some((trigger) => trigger.kind === "schedule");
  const events = active.triggers.some((trigger) => trigger.kind === "event");
  if (!schedules && !events) return { ...base, state: "disabled", reasonCode: "AGENT_NO_AUTOMATIC_TRIGGER" };
  if (project.paused) return { ...base, state: "paused", reasonCode: "PROJECT_PAUSED" };
  if (status === "paused") return { ...base, state: "paused", reasonCode: "AGENT_PAUSED" };
  if (status === "budget_exhausted") return { ...base, state: "blocked", reasonCode: "AGENT_BUDGET_EXHAUSTED" };
  const reasonCode = schedules
    ? staticScheduleBlocker(entitlements)
    : !agentAutomationEnabled()
      ? "AGENT_AUTOMATION_DISABLED"
      : !entitled(entitlements, "agentsAutomation") || !entitled(entitlements, { triggerKind: "event" })
        ? "AGENT_EVENT_ENTITLEMENT_REQUIRED"
        : null;
  if (!schedules) return {
    ...base,
    state: reasonCode ? "blocked" : "disabled",
    reasonCode: reasonCode ?? "AGENT_NO_SCHEDULE_TRIGGER",
  };
  const since = Math.max(
    Date.parse(activation.activatedAt),
    Date.parse(activation.scheduledSince ?? activation.activatedAt),
    project.scheduleResumedAt?.getTime() ?? 0,
  );
  const nextSlotAt = iso(plannedScheduleSlots(
    active, project.timezone, new Date(Math.max(since, at.getTime() + 1)), new Date(at.getTime() + 8 * DAY),
  )[0]);
  if (reasonCode) return { ...base, nextSlotAt, state: "blocked", reasonCode };
  if (cursor?.reasonCode === "AGENT_SCHEDULE_SWEEP_FAILED")
    return { ...base, nextSlotAt, state: "degraded", reasonCode: cursor.reasonCode };

  const from = Math.max(since, (evidence?.evaluatedThrough.getTime() ?? since - 1) + 1);
  // A weekly schedule has a slot within eight days. This also keeps stale interval
  // cursors cheap to inspect regardless of how long the worker has been down.
  const due = from <= at.getTime() ? plannedScheduleSlots(
    active, project.timezone, new Date(from), new Date(Math.min(at.getTime(), from + 8 * DAY)),
  )[0] : undefined;
  const overdueSince = iso(due);
  if (evidence?.reasonCode)
    return { ...base, nextSlotAt, overdueSince, state: "blocked", reasonCode: evidence.reasonCode };
  if (due && at.getTime() - due.getTime() >= SCHEDULER_WARNING_MS) {
    const expired = at.getTime() - due.getTime() > effectiveScheduleRecovery(active).maxAgeMs;
    return {
      ...base, nextSlotAt, overdueSince, state: "degraded",
      reasonCode: expired ? "AGENT_SLOT_PAST_RECOVERY" : "AGENT_SCHEDULER_OVERDUE",
    };
  }
  if (!evidence?.lastSuccessfulSweepAt)
    return { ...base, nextSlotAt, overdueSince, state: "unknown", reasonCode: "AGENT_SCHEDULER_UNVERIFIED" };
  if (at.getTime() - evidence.lastSuccessfulSweepAt.getTime() >= SCHEDULER_WARNING_MS)
    return { ...base, nextSlotAt, overdueSince, state: "degraded", reasonCode: "AGENT_SCHEDULER_STALE" };
  return { ...base, nextSlotAt, overdueSince, state: "ready", reasonCode: null };
}

/** A slot and its linked scheduled order belong to the immutable active version.
 * Check historical module permissions before using a version in history or aggregates. */
async function visibleVersions(
  tx: DbTx,
  scope: Scope,
  agentId: string,
  mayInclude: (definition: AgentDefinition) => boolean,
): Promise<number[]> {
  const rows = await tx.$queryRaw<Array<{ data: unknown }>>`
    SELECT DISTINCT ON ("data" #>> '{activation,version}') "data"
    FROM "EntityVersion"
    WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
      AND "entityId" = ${agentId}::uuid AND "data" #>> '{activation,version}' IS NOT NULL
    ORDER BY "data" #>> '{activation,version}', "version" ASC
  `;
  return rows.flatMap(({ data }) => {
    const result = AgentDefinition.safeParse({ ...(data as object), draft: null });
    if (!result.success || !result.data.activation || !maySeeAgent(scope, result.data) || !mayInclude(result.data)) return [];
    return [result.data.activation.version];
  });
}

async function recentScheduledDispatches(
  tx: DbTx,
  scope: Scope,
  agentId: string,
  versions: readonly number[],
  at: Date,
) {
  if (!versions.length) return { pending: 0, dispatched: 0 };
  const [counts] = await tx.$queryRaw<Array<{ pending: bigint; dispatched: bigint }>>`
    SELECT
      count(*) FILTER (WHERE outbox."dispatchedAt" IS NULL) AS pending,
      count(*) FILTER (WHERE outbox."dispatchedAt" IS NOT NULL) AS dispatched
    FROM "AgentWorkOrder" AS work
    JOIN "Outbox" AS outbox ON outbox."entityId" = work."jobId"
      AND outbox."workspaceId" = work."workspaceId" AND outbox."projectId" = work."projectId"
    WHERE work."workspaceId" = ${scope.workspaceId}::uuid AND work."projectId" = ${scope.projectId}::uuid
      AND work."agentId" = ${agentId}::uuid AND work.target = 'agent' AND work.origin = 'schedule'
      AND work."agentVersion" IN (${Prisma.join(versions)})
      AND work."createdAt" >= ${new Date(at.getTime() - DAY)}
      AND outbox.topic = ${AGENT_WORK_QUEUE}
  `;
  return { pending: Number(counts!.pending), dispatched: Number(counts!.dispatched) };
}

/** Read the metadata of an already authorized agent. MCP narrows historical
 * versions using the same module and content scopes as its agent reads. */
export async function visibleScheduleHistory(
  tx: DbTx,
  scope: Scope,
  agent: VisibleAgent,
  input: { before?: string; limit: number },
  mayInclude: (definition: AgentDefinition) => boolean = () => true,
) {
  const at = new Date();
  const versions = await visibleVersions(tx, scope, agent.id, mayInclude);
  const key = { ...projectKey(scope), agentId: agent.id };
  const slot = { ...key, activationVersion: { in: versions } };
  const work = { ...key, target: "agent", origin: "schedule", agentVersion: { in: versions } };
  const [statuses, rows, grouped, lastSlot, latest, started, succeeded, delivered, project, dispatches, testCapacity] = await Promise.all([
    visibleScheduleStatuses(tx, scope, [agent], at),
    tx.agentScheduleSlot.findMany({
      where: { ...slot, ...(input.before ? { plannedAt: { lt: new Date(input.before) } } : {}) },
      orderBy: { plannedAt: "desc" },
      take: input.limit + 1,
    }),
    tx.agentScheduleSlot.groupBy({ by: ["state"], where: slot, _count: { _all: true } }),
    tx.agentScheduleSlot.findFirst({ where: slot, select: { plannedAt: true }, orderBy: { plannedAt: "desc" } }),
    tx.agentWorkOrder.findFirst({
      where: work, select: { createdAt: true, status: true, result: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }),
    tx.agentWorkOrder.aggregate({ where: work, _max: { startedAt: true } }),
    versions.length ? tx.$queryRaw<Array<{ finishedAt: Date | null }>>`
      SELECT max("finishedAt") AS "finishedAt" FROM "AgentWorkOrder"
      WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
        AND "agentId" = ${agent.id}::uuid AND "agentVersion" IN (${Prisma.join(versions)})
        AND target = 'agent' AND origin = 'schedule' AND status = 'succeeded'
        AND (result->'delivery'->>'state' = 'completed'
          OR (result->'delivery' IS NULL AND result->>'outcome' = 'done'))
    ` : [],
    tx.agentWorkOrder.aggregate({
      where: { ...work, OR: [
        { result: { path: ["delivery", "state"], equals: "completed" } },
        { result: { path: ["delivery", "state"], equals: "partial" } },
      ] },
      _max: { finishedAt: true },
    }),
    tx.project.findUniqueOrThrow({ where: { id: scope.projectId }, select: { workDueAt: true } }),
    recentScheduledDispatches(tx, scope, agent.id, versions, at),
    agent.status === "active" && agent.active && agent.activation
      ? agentTestCapacity(tx, scope, { id: agent.id, config: agent.active, activation: agent.activation }, at)
      : undefined,
  ]);
  const scheduling = statuses.get(agent.id)!;
  const schedulerLagSeconds = scheduling.overdueSince
    ? Math.max(0, Math.floor((at.getTime() - Date.parse(scheduling.overdueSince)) / 1000))
    : null;
  const counts = { queued: 0, recovered: 0, missed: 0, blocked: 0, skipped: 0 };
  for (const group of grouped) counts[agentSlotState.parse(group.state)] = group._count._all;
  const items = rows.slice(0, input.limit).map((row) => ({
    plannedAt: row.plannedAt.toISOString(),
    timeZone: row.timeZone,
    activationVersion: row.activationVersion,
    state: row.state,
    reasonCode: row.reasonCode,
    observedAt: row.observedAt.toISOString(),
    workOrderId: row.workOrderId,
    nextRetryAt: iso(row.nextRetryAt),
  }));
  return agentSchedulingView.parse({
    lifecycle: agent.status,
    scheduling,
    lastPlannedAt: iso(lastSlot?.plannedAt),
    lastCreatedAt: iso(latest?.createdAt),
    lastStartedAt: iso(started._max.startedAt),
    lastSucceededAt: iso(succeeded[0]?.finishedAt),
    lastDeliveredAt: iso(delivered._max.finishedAt),
    latestDelivery: readWorkOrderDelivery(latest?.result) ?? null,
    ...(testCapacity ? { testCapacity } : {}),
    latestWorkOrderStatus: latest?.status ?? null,
    operations: {
      workDueAt: project.workDueAt.toISOString(),
      schedulerLagSeconds,
      outboxLast24h: dispatches,
    },
    counts,
    items,
    nextCursor: rows.length > input.limit ? items.at(-1)!.plannedAt : null,
  });
}
