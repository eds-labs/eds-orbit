/**
 * The existing project scheduler evaluates configured agents in local project
 * time. Its cursor tracks the inclusive end of the historical scan. The slot
 * key ignores activation version so it also deduplicates across activations.
 */
import { withSavepoint, type DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import type { SchedulerContribution } from "../../jobs/types.ts";
import { entitlementsFor, type Entitlements } from "../../entitlements/entitlements.ts";
import { audit, DomainError } from "../../shared.ts";
import { localOf, resolveLocalTime } from "../../time/zoned-time.ts";
import { AGENT_DEFINITIONS, AgentDefinition, type AgentActivation, type AgentConfig, type Trigger } from "../definitions/schema.ts";
import { assertScheduleAuthority, staticScheduleBlocker } from "./schedule-guards.ts";
import { effectiveScheduleRecovery, MINUTE_MS, NORMAL_TICK_MS } from "./schedule-policy.ts";
import { insertWorkOrder } from "../work-orders/service.ts";

export { SLOT_GRACE_MS } from "./schedule-policy.ts";

const DAY = 86_400_000;
const HORIZON_DAYS = 8;
const HISTORY_BATCH_SIZE = 32;
const MAX_BATCH_SPAN = 7 * DAY;
const FAULT_RETRY_MS = 5 * MINUTE_MS;
const RETRY_MS = MINUTE_MS;
const SCHEDULE_SWEEP_FAILED = "AGENT_SCHEDULE_SWEEP_FAILED";

type ScheduleTrigger = Extract<Trigger, { kind: "schedule" }>;
type Cursor = NonNullable<Awaited<ReturnType<DbTx["agentScheduleCursor"]["findFirst"]>>>;
type Slot = NonNullable<Awaited<ReturnType<DbTx["agentScheduleSlot"]["findFirst"]>>>;
type Decision = Pick<Slot, "reasonCode" | "workOrderId" | "nextRetryAt"> & {
  state: "queued" | "recovered" | "blocked" | "missed" | "skipped";
};
type ProjectSchedule = { timezone: string; scheduleResumedAt: Date | null; paused: boolean };

const instant = (local: string, timeZone: string) => {
  const r = resolveLocalTime(local, timeZone);
  return r.kind === "exact" ? r.at : r.kind === "gap" ? r.suggestedAt : r.earlier;
};

/** ISO weekday 1 (Monday) to 7 (Sunday) of a local date `YYYY-MM-DD`. */
const weekday = (date: string) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

/** The trigger's slots in [from, to], ascending. */
export function slotsBetween(trigger: ScheduleTrigger, timeZone: string, from: Date, to: Date): Date[] {
  const out: Date[] = [];
  if (trigger.rhythm === "interval") {
    const step = trigger.everyMinutes! * 60_000;
    for (let at = Math.ceil(from.getTime() / step) * step; at <= to.getTime(); at += step)
      out.push(new Date(at));
    return out;
  }
  const first = Date.parse(`${localOf(from, timeZone).slice(0, 10)}T00:00:00Z`) - DAY;
  const last = Date.parse(`${localOf(to, timeZone).slice(0, 10)}T00:00:00Z`) + DAY;
  for (let day = first; day <= last; day += DAY) {
    const date = new Date(day).toISOString().slice(0, 10);
    if (trigger.rhythm === "weekly" && !trigger.days?.includes(weekday(date))) continue;
    for (const time of trigger.times) {
      const at = instant(`${date}T${time}`, timeZone);
      if (at >= from && at <= to) out.push(at);
    }
  }
  return [...new Map(out.map((d) => [d.getTime(), d])).values()].sort((a, b) => a.getTime() - b.getTime());
}

/** All configured slots in a window, merged across triggers. */
export function plannedScheduleSlots(config: Pick<AgentConfig, "triggers">, timeZone: string, from: Date, to: Date) {
  if (from > to) return [];
  const slots = config.triggers
    .filter((trigger): trigger is ScheduleTrigger => trigger.kind === "schedule")
    .flatMap((trigger) => slotsBetween(trigger, timeZone, from, to));
  return [...new Map(slots.map((slot) => [slot.getTime(), slot])).values()]
    .sort((a, b) => a.getTime() - b.getTime());
}

const hasSchedule = (config: AgentConfig | null): config is AgentConfig =>
  Boolean(config?.triggers.some((trigger) => trigger.kind === "schedule"));

const slotKey = (agentId: string, slot: Date) => `agent:${agentId}:slot:${slot.toISOString()}`;
const cursorKey = (projectId: string, agentId: string) => ({ projectId, agentId });
const spanStart = (activation: AgentActivation, project: ProjectSchedule) => Math.max(
  Date.parse(activation.scheduledSince ?? activation.activatedAt),
  project.scheduleResumedAt?.getTime() ?? 0,
);

async function projectSchedule(tx: DbTx, scope: Scope) {
  return tx.project.findUniqueOrThrow({
    where: { id: scope.projectId },
    select: { timezone: true, scheduleResumedAt: true, paused: true },
  });
}

async function definitionsAndCursors(tx: DbTx, scope: Scope) {
  const keys = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const rows = await tx.entity.findMany({
    where: { ...keys, kind: AGENT_DEFINITIONS },
    select: { id: true, data: true },
  });
  const cursors = await tx.agentScheduleCursor.findMany({ where: keys });
  const byId = new Map(cursors.map((cursor) => [cursor.agentId, cursor]));
  return rows.map(({ id, data }) => ({ id, cursor: byId.get(id), definition: AgentDefinition.safeParse(data) }));
}

async function writeCursor(
  tx: DbTx,
  scope: Scope,
  agentId: string,
  update: Pick<Cursor, "activationVersion" | "evaluatedThrough" | "lastSuccessfulSweepAt" | "reasonCode" | "bootstrapAt">,
) {
  const key = cursorKey(scope.projectId, agentId);
  await tx.agentScheduleCursor.upsert({
    where: { projectId_agentId: key },
    create: { workspaceId: scope.workspaceId, ...key, ...update },
    update,
  });
}

const decision = (state: Decision["state"], reasonCode: string | null, workOrderId: string | null = null, nextRetryAt: Date | null = null): Decision =>
  ({ state, reasonCode, workOrderId, nextRetryAt });

function retryExpiry(plannedAt: Date, config: AgentConfig) {
  return plannedAt.getTime() + effectiveScheduleRecovery(config).maxAgeMs;
}

async function finishOldRetries(
  tx: DbTx,
  scope: Scope,
  agentId: string,
  reasonCode: string,
  at: Date,
  active?: { version: number; since: number },
) {
  await tx.agentScheduleSlot.updateMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      agentId,
      nextRetryAt: { not: null },
      ...(active ? {
        OR: [
          { activationVersion: { not: active.version } },
          { plannedAt: { lt: new Date(active.since) } },
        ],
      } : {}),
    },
    data: { state: "skipped", reasonCode, observedAt: at, nextRetryAt: null, noticeSentAt: null },
  });
}

async function evaluateSlot(
  tx: DbTx,
  scope: Scope,
  at: Date,
  project: ProjectSchedule,
  agent: { id: string; config: AgentConfig; activation: AgentActivation },
  slot: Date,
  allowed: ReadonlySet<number>,
  bootstrapAt: Date,
  previousBlocker: string | null,
  existing: Slot | undefined,
  existingWorkOrder: { id: string; activationVersion: number | null } | undefined,
  checkAuthority: () => Promise<void>,
) {
  const age = at.getTime() - slot.getTime();
  const recovered = age > NORMAL_TICK_MS;
  const key = { ...cursorKey(scope.projectId, agent.id), plannedAt: slot };
  const expiredAt = retryExpiry(slot, agent.config);
  let result: Decision;
  let queued = 0;
  if (existingWorkOrder) {
    result = decision("queued", null, existingWorkOrder.id);
  } else if (at.getTime() > expiredAt) {
    result = decision("missed", existing?.reasonCode ?? "SCHEDULE_RECOVERY_EXPIRED");
  } else if (slot.getTime() < bootstrapAt.getTime() - NORMAL_TICK_MS) {
    result = previousBlocker
      ? decision("blocked", previousBlocker)
      : decision("missed", "SCHEDULE_BOOTSTRAP_NO_RECOVERY");
  } else if (recovered && !allowed.has(slot.getTime())) {
    result = decision("skipped", "SCHEDULE_RECOVERY_LIMIT");
  } else {
    try {
      await checkAuthority();
      const { created, workOrder } = await insertWorkOrder(tx, scope, {
        agentId: agent.id,
        origin: "schedule",
        originRef: slot.toISOString(),
        idempotencyKey: slotKey(agent.id, slot),
        requestedBy: { kind: "schedule" },
        input: { schedule: { plannedAt: slot.toISOString(), timeZone: project.timezone, recovered } },
      }, at);
      queued = Number(created);
      result = decision(recovered ? "recovered" : "queued", null, workOrder.id);
    } catch (error) {
      // Business refusal writes a decision; SQL and infrastructure errors roll
      // back the entire agent savepoint, including any job or outbox write.
      if (!(error instanceof DomainError)) throw error;
      const retryAt = Math.min(at.getTime() + RETRY_MS, expiredAt + 1);
      const transient = error.code === "AGENT_CONCURRENCY_LIMIT";
      result = decision("blocked", error.code, null, transient ? new Date(retryAt) : null);
    }
  }

  if (existing) {
    await tx.agentScheduleSlot.update({
      where: { projectId_agentId_plannedAt: key },
      data: {
        ...result,
        observedAt: at,
        ...(existing.state !== result.state || existing.reasonCode !== result.reasonCode ? { noticeSentAt: null } : {}),
      },
    });
  } else {
    await tx.agentScheduleSlot.create({
      data: {
        workspaceId: scope.workspaceId,
        ...key,
        activationVersion: existingWorkOrder?.activationVersion ?? agent.activation.version,
        timeZone: project.timezone,
        observedAt: at,
        ...result,
      },
    });
  }
  return queued;
}

async function sweepAgent(
  tx: DbTx,
  scope: Scope,
  at: Date,
  project: ProjectSchedule,
  data: { id: string; definition: AgentDefinition; cursor: Cursor | undefined },
  entitlements: Entitlements,
) {
  const { id, definition, cursor } = data;
  const { status, active: config, activation } = definition;
  if (status !== "active" || !activation || !hasSchedule(config)) {
    if (cursor) await finishOldRetries(tx, scope, id, "AGENT_NOT_ACTIVE", at);
    return 0;
  }
  const timestamp = at.getTime();
  const since = spanStart(activation, project);
  if (timestamp < since) return 0;
  const previous = cursor?.activationVersion === activation.version ? cursor.evaluatedThrough.getTime() : since - 1;
  if (previous > timestamp) return 0;
  const from = Math.max(since, previous + 1);
  const agent = { id, config, activation };
  const staticBlocker = staticScheduleBlocker(entitlements);
  let reasonCode: string | null = staticBlocker;
  let authority: Promise<void> | undefined;
  const checkAuthority = () => authority ??= assertScheduleAuthority(tx, scope, agent, entitlements, at).catch((error: unknown) => {
    if (error instanceof DomainError) reasonCode = error.code;
    throw error;
  });
  const previousBlocker = cursor?.reasonCode && cursor.reasonCode !== SCHEDULE_SWEEP_FAILED &&
    cursor.reasonCode !== "AGENT_DEFINITION_INVALID" ? cursor.reasonCode : null;
  // Refresh previously blocked authority even between slots. No elapsed time
  // counts as authorized after a known block until authority is seen restored.
  if (!staticBlocker && previousBlocker) {
    await checkAuthority().catch((error: unknown) => {
      if (!(error instanceof DomainError)) throw error;
    });
  }
  const restoredFrom = reasonCode === null ? previousBlocker : null;
  const bootstrapAt = restoredFrom ? new Date(timestamp + NORMAL_TICK_MS) : (cursor?.bootstrapAt ?? at);
  const { timezone } = project;
  await finishOldRetries(tx, scope, id, "AGENT_SCHEDULE_WINDOW_ENDED", at, { version: activation.version, since });

  const batchEnd = Math.min(timestamp, from + MAX_BATCH_SPAN);
  const batch = plannedScheduleSlots(config, timezone, new Date(from), new Date(batchEnd));
  const history = batch.slice(0, HISTORY_BATCH_SIZE);
  const processedThrough = batch.length > history.length ? history.at(-1)!.getTime() : batchEnd;
  const recovery = effectiveScheduleRecovery(config);
  const late = plannedScheduleSlots(
    config,
    timezone,
    new Date(Math.max(since, timestamp - recovery.maxAgeMs)),
    new Date(timestamp - NORMAL_TICK_MS - 1),
  );
  const allowed = new Set(late.reverse().slice(0, recovery.maxCatchUpRuns).map((slot) => slot.getTime()));
  const live = plannedScheduleSlots(config, timezone, new Date(Math.max(from, timestamp - NORMAL_TICK_MS)), at);
  const recoverable = late.filter((slot) => slot.getTime() >= from && allowed.has(slot.getTime()));
  const pending = await tx.agentScheduleSlot.findMany({
    where: { workspaceId: scope.workspaceId, projectId: scope.projectId, agentId: id, nextRetryAt: { lte: at } },
    orderBy: { plannedAt: "desc" },
    take: HISTORY_BATCH_SIZE,
  });
  const due = [...new Map([...live, ...recoverable, ...pending.map((row) => row.plannedAt), ...history]
    .map((slot) => [slot.getTime(), slot])).values()];
  const keys = { workspaceId: scope.workspaceId, projectId: scope.projectId, agentId: id };
  const [stored, oldOrders] = await Promise.all([
    tx.agentScheduleSlot.findMany({ where: { ...keys, plannedAt: { in: due } } }),
    tx.agentWorkOrder.findMany({
      where: { ...keys, idempotencyKey: { in: due.map((slot) => slotKey(id, slot)) } },
      select: { idempotencyKey: true, id: true, agentVersion: true },
    }),
  ]);
  const slotsByDate = new Map(stored.map((row) => [row.plannedAt.getTime(), row]));
  const ordersByKey = new Map(oldOrders.map((row) => [row.idempotencyKey, { id: row.id, activationVersion: row.agentVersion }]));
  let queued = 0;
  for (const slot of due) {
    const existing = slotsByDate.get(slot.getTime());
    if (existing && (!existing.nextRetryAt || existing.nextRetryAt > at)) continue;
    queued += await evaluateSlot(tx, scope, at, project, agent, slot, allowed, bootstrapAt, restoredFrom, existing, ordersByKey.get(slotKey(id, slot)), checkAuthority);
  }
  await writeCursor(tx, scope, id, {
    activationVersion: activation.version,
    evaluatedThrough: new Date(Math.max(previous, processedThrough)),
    lastSuccessfulSweepAt: at,
    reasonCode,
    bootstrapAt,
  });
  return queued;
}

export const agentScheduleScheduler: SchedulerContribution = {
  async sweep(tx, scope, at, fault) {
    const project = await projectSchedule(tx, scope);
    if (project.paused) return { queued: 0 };
    const entitlements = await entitlementsFor(scope.workspaceId);
    let queued = 0;
    for (const item of await definitionsAndCursors(tx, scope)) {
      const current = item.definition;
      if (current.success) {
        queued += await withSavepoint(tx, () => sweepAgent(tx, scope, at, project, { ...item, definition: current.data }, entitlements), async () => {
          fault?.("agent-schedule");
          if (item.cursor?.reasonCode !== SCHEDULE_SWEEP_FAILED)
            await audit(tx, scope, "agent.schedule_degraded", item.id, { reasonCode: SCHEDULE_SWEEP_FAILED });
          await writeCursor(tx, scope, item.id, {
            activationVersion: item.cursor?.activationVersion ?? 0,
            evaluatedThrough: item.cursor?.evaluatedThrough ?? new Date(0),
            lastSuccessfulSweepAt: item.cursor?.lastSuccessfulSweepAt ?? null,
            reasonCode: SCHEDULE_SWEEP_FAILED,
            bootstrapAt: item.cursor?.bootstrapAt ?? at,
          });
          return 0;
        });
      } else {
        fault?.("agent-schedule");
        const reasonCode = "AGENT_DEFINITION_INVALID";
        if (item.cursor?.reasonCode !== reasonCode) {
          await audit(tx, scope, "agent.schedule_degraded", item.id, { reasonCode });
          await writeCursor(tx, scope, item.id, {
            activationVersion: item.cursor?.activationVersion ?? 0,
            evaluatedThrough: item.cursor?.evaluatedThrough ?? new Date(0),
            lastSuccessfulSweepAt: item.cursor?.lastSuccessfulSweepAt ?? null,
            reasonCode,
            bootstrapAt: item.cursor?.bootstrapAt ?? at,
          });
        }
      }
    }
    return { queued };
  },
  async nextDueAt(tx, scope, at, fault) {
    const project = await projectSchedule(tx, scope);
    if (project.paused) return null;
    const timestamp = at.getTime();
    const horizon = new Date(timestamp + HORIZON_DAYS * DAY);
    let next: Date | null = null;
    const consider = (due: Date | undefined | null) => {
      if (due && (!next || due < next)) next = due;
    };
    for (const item of await definitionsAndCursors(tx, scope)) {
      if (!item.definition.success) {
        fault?.("agent-schedule");
        continue;
      }
      const { status, active: config, activation } = item.definition.data;
      if (status !== "active" || !activation || !hasSchedule(config)) continue;
      if (item.cursor?.reasonCode === SCHEDULE_SWEEP_FAILED) {
        consider(new Date(timestamp + FAULT_RETRY_MS));
        continue;
      }
      const since = spanStart(activation, project);
      const evaluated = item.cursor?.activationVersion === activation.version ? item.cursor.evaluatedThrough.getTime() : since - 1;
      if (evaluated < timestamp && since <= timestamp) consider(new Date(timestamp + RETRY_MS));
      consider(plannedScheduleSlots(config, project.timezone, new Date(Math.max(since, timestamp + 1)), horizon)[0]);
    }
    const retry = await tx.agentScheduleSlot.findFirst({
      where: { workspaceId: scope.workspaceId, projectId: scope.projectId, nextRetryAt: { not: null } },
      orderBy: { nextRetryAt: "asc" },
      select: { nextRetryAt: true },
    });
    if (retry?.nextRetryAt) consider(new Date(Math.max(timestamp + RETRY_MS, retry.nextRetryAt.getTime())));
    return next;
  },
};
