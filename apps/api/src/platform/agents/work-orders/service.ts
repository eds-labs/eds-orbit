/**
 * Agent work orders (ADR 0021 §6, plan §2.4–§2.5, WP1.6): one durable unit
 * of agent work per row of the project table AgentWorkOrder. A work order
 * freezes the agent's activated version, its allowlist, its sponsor and its
 * requester, and is executed by the worker (queue class `agent_work`).
 */
import { z } from "zod";
import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import { enqueue } from "../../jobs/enqueue.ts";
import { requireEntitlement } from "../../entitlements/entitlements.ts";
import { audit, DomainError } from "../../shared.ts";
import { resolveLocalTime } from "../../time/zoned-time.ts";
import { effectiveRole, moduleScope } from "../../tenancy/module-roles.ts";
import {
  AGENTS_READ,
  AGENTS_RUN,
  authorize,
  can,
  PROJECT_READ,
  PROJECT_WRITE,
} from "../../tenancy/permissions.ts";
import type { AgentActivation, AgentConfig } from "../definitions/schema.ts";
import { effectiveScheduleRecovery, plannedScheduleSlots } from "../triggers/schedule-policy.ts";
import { agentScheduleAutomationEnabled } from "../definitions/flags.ts";
import { readVisibleAgent } from "../definitions/service.ts";
import { readAgentDefinition } from "../definitions/store.ts";
import { publicWorkOrderResult, readWorkOrderDelivery } from "./progress.ts";

export const AGENT_WORK_QUEUE = "agent_work";
// Workers from before test mode never consume test orders, including rollback.
export const AGENT_TEST_WORK_QUEUE = "agent_work_test";
/** Statuses of a work order that has not ended. */
export const OPEN_STATUSES = ["queued", "awaiting_start", "running", "waiting_approval"] as const;
/** How long a queued work order may wait for a free slot before it fails. */
export const WORK_ORDER_WAIT_MS = 3_600_000;
const MAX_GOAL = 2000;

export { agentAutomationEnabled, agentPlatformEnabled } from "../definitions/flags.ts";

export type WorkOrderOrigin = "manual" | "schedule" | "event" | "assistant" | "agent" | "mcp";
export type WorkOrderRunMode = "live" | "test";

// A canceled worker still holds its slot until it has stopped and accounted for
// the calls it started. Database writers share the project's scoped lock.
export const DRAINING_WORK_ORDER = {
  status: "canceled",
  startedAt: { not: null },
  finishedAt: null,
};
export const NATIVE_WORK_ORDER = { origin: "manual", startRequestId: null };
export const RESERVED_WORK_ORDER_SLOT = {
  OR: [{ status: { in: ["queued", "awaiting_start", "running"] } }, DRAINING_WORK_ORDER],
};

export function isNativeWorkOrder(row: { origin: string; startRequestId: string | null }) {
  return row.origin === NATIVE_WORK_ORDER.origin && row.startRequestId === null;
}

const nativeRunMetadata = z.object({
  mode: z.enum(["live", "test"]),
  testTargetAt: z.iso.datetime().optional(),
  retryOfWorkOrderId: z.uuid().optional(),
  retryRootWorkOrderId: z.uuid().optional(),
});
type NativeRunMetadata = z.infer<typeof nativeRunMetadata>;
const NATIVE_RUN_KEY = "_orbitNativeRun";

/** Internal start metadata is server-owned, never returned as model input. */
export function readNativeRun(row: WorkOrderRow): NativeRunMetadata {
  if (!isNativeWorkOrder(row)) return { mode: "live" };
  const stored = (row.input as Record<string, unknown> | null)?.[NATIVE_RUN_KEY];
  if (stored === undefined) return { mode: "live" };
  const metadata = nativeRunMetadata.safeParse(stored);
  return metadata.success ? metadata.data : { mode: "test" };
}

export function workOrderQueue(row: WorkOrderRow) {
  return readNativeRun(row).mode === "test" ? AGENT_TEST_WORK_QUEUE : AGENT_WORK_QUEUE;
}

export function workOrderModelInput(row: WorkOrderRow) {
  if (!isNativeWorkOrder(row)) return row.input;
  const { [NATIVE_RUN_KEY]: _native, ...input } = (row.input ?? {}) as Record<string, unknown>;
  return input;
}

/** The frozen allowlist as stored (sets as sorted arrays). */
export function allowSnapshot(config: AgentConfig) {
  return {
    tools: [...config.tools].sort(),
    modules: [...config.modules].sort(),
    mode: config.mode,
    knowledge: config.knowledge,
  };
}

/** Whether the member may see a work order: agents read and read in every module it may use. */
export function maySeeWorkOrder(scope: Scope, row: { allow: unknown }) {
  if (!can(scope, AGENTS_READ)) return false;
  const modules = ((row.allow as { modules?: string[] })?.modules ?? []) as string[];
  return modules.every(
    (module) =>
      effectiveRole(scope, module) !== "none" &&
      can(moduleScope(scope, module), PROJECT_READ),
  );
}

const UTC_DAY_MS = 86_400_000;
const utcDay = (at: Date) => new Date(Math.floor(at.getTime() / UTC_DAY_MS) * UTC_DAY_MS);

export async function agentTestCapacity(
  tx: DbTx,
  scope: Scope,
  agent: { id: string; config: AgentConfig; activation: AgentActivation },
  at: Date,
  knownUsed?: number,
) {
  const start = utcDay(at);
  const end = new Date(start.getTime() + UTC_DAY_MS);
  const key = { workspaceId: scope.workspaceId, projectId: scope.projectId, agentId: agent.id };
  const max = agent.config.limits.maxRunsPerDay;
  const used = knownUsed ?? await tx.agentWorkOrder.count({
    where: { ...key, createdAt: { gte: start, lt: end } },
  });
  let reserved = 0;
  if (used < max && agentScheduleAutomationEnabled() && agent.config.triggers.some(({ kind }) => kind === "schedule")) {
    const project = await tx.project.findUniqueOrThrow({
      where: { id: scope.projectId },
      select: { paused: true, timezone: true, scheduleResumedAt: true },
    });
    if (!project.paused) {
      const firstEligible = Math.max(start.getTime(),
        Date.parse(agent.activation.scheduledSince ?? agent.activation.activatedAt),
        project.scheduleResumedAt?.getTime() ?? 0,
        at.getTime() - effectiveScheduleRecovery(agent.config).maxAgeMs,
      );
      const slots = plannedScheduleSlots(agent.config, project.timezone, new Date(firstEligible), new Date(end.getTime() - 1));
      if (slots.length) {
        const settled = await tx.agentScheduleSlot.count({
          where: {
            ...key, plannedAt: { in: slots },
            OR: [{ workOrderId: { not: null } }, { nextRetryAt: null }],
          },
        });
        reserved = Math.min(max - used, slots.length - settled);
      }
    }
  }
  return { used, max, reserved, remaining: Math.max(0, max - used - reserved), resetsAt: end.toISOString() };
}

/**
 * Inserts a work order for an active agent and queues it, or returns the
 * existing one with the same idempotency key. Refuses AGENT_NOT_ACTIVE,
 * AGENT_RUN_LIMIT (the day's runs used up) and, for a subject, returns the
 * open work order of the same agent and subject instead of a second one.
 */
export async function insertWorkOrder(
  tx: DbTx,
  scope: Scope,
  input: {
    agentId: string;
    origin: WorkOrderOrigin;
    originRef?: string | null;
    idempotencyKey: string;
    requestedBy: Record<string, unknown>;
    requesterUserId?: string | null;
    goal?: string;
    subject?: { type: string; id: string } | null;
    input?: Record<string, unknown>;
    // Domain-owned approval may narrow the configured tools for this one run.
    restrictTools?: readonly string[];
    restrictCeilingMicros?: number;
    availableAt?: Date;
    startRequestId?: string;
    parent?: { id: string; rootId: string; depth: number; ceilingMicros?: number } | null;
  },
  now = new Date(),
) {
  const existing = await tx.agentWorkOrder.findUnique({
    where: { projectId_idempotencyKey: { projectId: scope.projectId, idempotencyKey: input.idempotencyKey } },
  });
  if (existing) return { workOrder: existing, created: false };
  const stored = await readAgentDefinition(tx, scope, input.agentId);
  const { definition } = stored;
  if (definition.status !== "active" || !definition.active || !definition.activation)
    throw new DomainError("AGENT_NOT_ACTIVE", 409);
  const config = definition.active;
  if (isNativeWorkOrder({ origin: input.origin, startRequestId: input.startRequestId ?? null })) {
    const pending = await tx.agentWorkOrder.findFirst({
      where: {
        projectId: scope.projectId,
        target: "agent",
        agentId: input.agentId,
        OR: [{ status: { in: [...OPEN_STATUSES] } }, DRAINING_WORK_ORDER],
      },
      select: { id: true },
    });
    if (pending) throw new DomainError("AGENT_CONCURRENCY_LIMIT", 409);
  }
  if (input.origin === "schedule") {
    const project = await tx.project.findUniqueOrThrow({
      where: { id: scope.projectId },
      select: { paused: true, scheduleResumedAt: true },
    });
    if (project.paused) throw new DomainError("PROJECT_PAUSED", 409);
    const scheduledSince = Math.max(
      Date.parse(definition.activation.scheduledSince ?? definition.activation.activatedAt),
      project.scheduleResumedAt?.getTime() ?? 0,
    );
    const plannedAt = Date.parse(input.originRef ?? "");
    if (!Number.isFinite(plannedAt) || plannedAt < scheduledSince || plannedAt > now.getTime())
      throw new DomainError("AGENT_SCHEDULE_WINDOW_ENDED", 409);
    const pending = await tx.agentWorkOrder.findMany({
      where: {
        projectId: scope.projectId,
        agentId: input.agentId,
        ...RESERVED_WORK_ORDER_SLOT,
      },
      select: { origin: true, startRequestId: true },
      take: config.limits.maxConcurrent,
    });
    if (pending.length >= config.limits.maxConcurrent || pending.some(isNativeWorkOrder))
      throw new DomainError("AGENT_CONCURRENCY_LIMIT", 409);
  }
  const allowedTools = input.restrictTools && new Set(input.restrictTools);
  if (input.subject) {
    const open = await tx.agentWorkOrder.findFirst({
      where: {
        projectId: scope.projectId,
        agentId: input.agentId,
        subjectType: input.subject.type,
        subjectId: input.subject.id,
        status: { in: [...OPEN_STATUSES] },
      },
    });
    if (open) return { workOrder: open, created: false };
  }
  const day = utcDay(now);
  const today = await tx.agentWorkOrder.count({
    where: { projectId: scope.projectId, agentId: input.agentId,
      createdAt: { gte: day, lt: new Date(day.getTime() + UTC_DAY_MS) } },
  });
  if (today >= config.limits.maxRunsPerDay) throw new DomainError("AGENT_RUN_LIMIT", 429);
  if (isNativeWorkOrder({ origin: input.origin, startRequestId: input.startRequestId ?? null }) &&
    nativeRunMetadata.safeParse(input.input?.[NATIVE_RUN_KEY]).data?.mode === "test" &&
    config.triggers.some(({ kind }) => kind === "schedule")) {
    const capacity = await agentTestCapacity(tx, scope, {
      id: input.agentId, config, activation: definition.activation,
    }, now, today);
    if (!capacity.remaining) throw new DomainError("AGENT_SCHEDULE_CAPACITY_RESERVED", 429);
  }
  const id = crypto.randomUUID();
  const ceiling = Math.min(
    config.budget.runCeilingMicros,
    input.parent?.ceilingMicros ?? Number.MAX_SAFE_INTEGER,
    input.restrictCeilingMicros ?? Number.MAX_SAFE_INTEGER,
  );
  const workOrder = await tx.agentWorkOrder.create({
    data: {
      id,
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      target: "agent",
      agentId: input.agentId,
      agentVersion: definition.activation.version,
      configHash: definition.activation.configHash,
      origin: input.origin,
      originRef: input.originRef ?? null,
      subjectType: input.subject?.type ?? null,
      subjectId: input.subject?.id ?? null,
      idempotencyKey: input.idempotencyKey,
      requestedBy: {
        ...input.requestedBy,
        ...(input.requesterUserId ? { requesterUserId: input.requesterUserId } : {}),
      },
      sponsorUserId: definition.activation.sponsorUserId,
      allow: allowSnapshot(allowedTools
        ? { ...config, tools: config.tools.filter((name) => allowedTools.has(name)) }
        : config),
      parentId: input.parent?.id ?? null,
      rootId: input.parent?.rootId ?? id,
      depth: input.parent ? input.parent.depth + 1 : 0,
      goal: (input.goal ?? "").slice(0, MAX_GOAL),
      input: (input.input ?? {}) as object,
      status: "queued",
      createdAt: now,
      startRequestId: input.startRequestId,
      ceilingMicros: BigInt(ceiling),
      expiresAt: new Date(now.getTime() + WORK_ORDER_WAIT_MS),
    },
  });
  const job = await enqueue(tx, scope, workOrderQueue(workOrder), id, `agent-work-order:${id}`, input.availableAt ?? now);
  await tx.agentWorkOrder.update({ where: { id }, data: { jobId: job.id } });
  await audit(tx, scope, "agent_work_order.started", id, {
    agentId: input.agentId,
    agentVersion: definition.activation.version,
    origin: input.origin,
    ...(readNativeRun(workOrder).mode === "test" ? { mode: "test" } : {}),
  });
  return { workOrder, created: true };
}

export const manualRunInput = z.strictObject({
  requestId: z.uuid(),
  goal: z.string().max(MAX_GOAL).optional(),
  subject: z.strictObject({ type: z.string().min(1).max(80), id: z.string().min(1).max(200) }).optional(),
});

const expectedActivationVersion = z.int().positive().optional();
const nativeRunInput = manualRunInput.extend({
  mode: z.enum(["live", "test"]).optional(),
  expectedActivationVersion,
  testTargetLocal: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).optional(),
}).refine(({ mode, testTargetLocal }) => !testTargetLocal || mode === "test", {
  path: ["testTargetLocal"],
  message: "A target date is only available in test mode",
});
const nativeRetryInput = z.strictObject({
  requestId: z.uuid(),
  mode: z.literal("test").optional(),
  expectedActivationVersion,
});

function assertModuleEditors(scope: Scope, modules: readonly string[]) {
  for (const module of modules)
    if (effectiveRole(scope, module) === "none" || !can(moduleScope(scope, module), PROJECT_WRITE))
      throw new DomainError("AGENT_PRINCIPAL_FORBIDDEN", 403);
}

/** A member may control agent work only with write access to every affected module. */
export function assertAgentRunModules(scope: Scope, modules: readonly string[]) {
  authorize(scope, AGENTS_RUN);
  assertModuleEditors(scope, modules);
}

/** Resolves the active configuration the requester may run manually. */
export async function assertManualWorkOrder(
  tx: DbTx,
  scope: Scope,
  agentId: string,
  options?: { allowScheduled?: boolean },
) {
  authorize(scope, AGENTS_RUN);
  const stored = await readVisibleAgent(tx, scope, agentId);
  const { definition } = stored;
  const { active, activation } = definition;
  if (definition.status !== "active" || !active || !activation)
    throw new DomainError("AGENT_NOT_ACTIVE", 409);
  if (!active.triggers.some((trigger) =>
    trigger.kind === "manual" || (options?.allowScheduled && trigger.kind === "schedule"),
  ))
    throw new DomainError("AGENT_TRIGGER_DISABLED", 409);
  assertModuleEditors(scope, active.modules);
  await requireEntitlement(scope.workspaceId, { triggerKind: "manual" });
  return { ...stored, definition: { ...definition, active, activation } };
}

/**
 * Starts native agent work confirmed by the requester in Orbit or by the
 * owner of an exact MCP request. MCP metadata comes from the approved action.
 */
export async function startManualWorkOrder(
  tx: DbTx,
  scope: Scope,
  agentId: string,
  raw: unknown,
  options?:
    | { origin: "mcp"; actionRequestId: string; originRef?: string }
    | { origin: "manual"; retryOf: WorkOrderRow },
) {
  authorize(scope, AGENTS_RUN);
  const input = nativeRunInput.parse(raw);
  const mcp = options?.origin === "mcp" ? options : undefined;
  if (mcp) manualRunInput.parse(raw);
  if (input.subject?.type === "seo.content_brief")
    throw new DomainError("SEO_CMS_HANDOFF_APPROVAL_REQUIRED", 403);
  const { definition: { activation } } = await assertManualWorkOrder(tx, scope, agentId, { allowScheduled: !mcp });
  if (input.expectedActivationVersion !== undefined && input.expectedActivationVersion !== activation.version)
    throw new DomainError("AGENT_VERSION_CHANGED", 409);
  const origin = mcp ? "mcp" : "manual";
  const old = options?.origin === "manual" ? options.retryOf : undefined;
  const mode = input.mode ?? "live";
  let testTargetAt = old ? readNativeRun(old).testTargetAt : undefined;
  if (input.testTargetLocal) {
    const { timezone } = await tx.project.findUniqueOrThrow({
      where: { id: scope.projectId },
      select: { timezone: true },
    });
    try {
      const target = resolveLocalTime(input.testTargetLocal, timezone);
      if (target.kind === "exact") testTargetAt = target.at.toISOString();
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
    if (!testTargetAt) throw new DomainError("AGENT_TEST_TARGET_INVALID", 400);
  }
  const originRef = mcp?.originRef ?? old?.id ?? null;
  const { workOrder, created } = await insertWorkOrder(tx, scope, {
    agentId,
    origin,
    originRef,
    idempotencyKey: `agent:${agentId}:${origin}:${mcp?.actionRequestId ?? input.requestId}`,
    startRequestId: mcp?.actionRequestId,
    requestedBy: { kind: "user", userId: scope.userId },
    requesterUserId: scope.userId,
    goal: input.goal ?? "",
    subject: input.subject ?? null,
    ...(!mcp ? {
      input: {
        [NATIVE_RUN_KEY]: {
          mode,
          ...(testTargetAt ? { testTargetAt } : {}),
          ...(old ? {
            retryOfWorkOrderId: old.id,
            retryRootWorkOrderId: readNativeRun(old).retryRootWorkOrderId ?? old.id,
          } : {}),
        } satisfies NativeRunMetadata,
      },
    } : {}),
    ...(old ? {
      restrictTools: allowSnapshotOf(old).tools,
      restrictCeilingMicros: Number(old.ceilingMicros),
    } : {}),
  });
  if (mcp && workOrder.startRequestId !== mcp.actionRequestId)
    throw new DomainError("AGENT_SUBJECT_ALREADY_OPEN", 409);
  if (!created && !mcp && (
    (workOrder.requestedBy as Record<string, unknown>).requesterUserId !== scope.userId ||
    workOrder.originRef !== originRef || workOrder.goal !== (input.goal ?? "") ||
    workOrder.subjectType !== (input.subject?.type ?? null) ||
    workOrder.subjectId !== (input.subject?.id ?? null) || readNativeRun(workOrder).mode !== mode ||
    readNativeRun(workOrder).testTargetAt !== testTargetAt
  )) throw new DomainError("IDEMPOTENCY_KEY_REUSED", 409);
  if (workOrder.agentVersion !== activation.version)
    throw new DomainError("AGENT_VERSION_CHANGED", 409);
  return workOrderView(workOrder);
}

/** Reads one work order the member may see (404 otherwise). */
export async function readWorkOrder(tx: DbTx, scope: Scope, id: string) {
  authorize(scope, AGENTS_READ);
  // Agent work only: an MCP task (target "assistant") is its user's alone.
  const row = await tx.agentWorkOrder.findFirst({ where: { id, projectId: scope.projectId, target: "agent" } });
  if (!row || !maySeeWorkOrder(scope, row)) throw new DomainError("NOT_FOUND", 404);
  return row;
}

export const listInput = z.strictObject({
  agentId: z.uuid().optional(),
  status: z.enum([...OPEN_STATUSES, "succeeded", "failed", "blocked", "canceled", "outcome_unknown"]).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

type WorkOrderRow = Awaited<ReturnType<DbTx["agentWorkOrder"]["findFirstOrThrow"]>>;
type WorkOrderCursor = Pick<WorkOrderRow, "id" | "createdAt">;

/** The member's visible work orders, newest first, paged by id cursor. */
export async function listWorkOrders(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
  mayInclude?: (row: WorkOrderRow) => boolean,
) {
  authorize(scope, AGENTS_READ);
  const input = listInput.parse(raw ?? {});
  const where = {
    projectId: scope.projectId,
    target: "agent",
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(input.status ? { status: input.status } : {}),
  };
  const cursorRow = input.cursor
    ? await tx.agentWorkOrder.findFirst({
        where: { id: input.cursor, projectId: scope.projectId, target: "agent" },
        select: { id: true, createdAt: true },
      })
    : null;
  const readPage = (cursor: WorkOrderCursor | null, take: number) => tx.agentWorkOrder.findMany({
    where: {
      ...where,
      ...(cursor ? { OR: [
        { createdAt: { lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, id: { lt: cursor.id } },
      ] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
  });
  if (!mayInclude) {
    const rows = await readPage(cursorRow, input.limit + 1);
    const items = rows.slice(0, input.limit).filter((row) => maySeeWorkOrder(scope, row));
    return {
      items: items.map(workOrderView),
      nextCursor: rows.length > input.limit ? rows[input.limit - 1]!.id : null,
    };
  }

  // Traverse rows hidden by module permissions without returning their IDs
  // as cursors. The next page starts from a row the caller can actually see.
  const visible: WorkOrderRow[] = [];
  const batchSize = Math.max(input.limit + 1, 100);
  let cursor = cursorRow;
  do {
    const rows = await readPage(cursor, batchSize);
    for (const row of rows) {
      if (maySeeWorkOrder(scope, row) && mayInclude(row)) visible.push(row);
      if (visible.length > input.limit) break;
    }
    cursor = rows.length === batchSize ? rows[rows.length - 1]! : null;
  } while (cursor && visible.length <= input.limit);
  return {
    items: visible.slice(0, input.limit).map(workOrderView),
    nextCursor: visible.length > input.limit ? visible[input.limit - 1]!.id : null,
  };
}

/**
 * Cancels a work order: one that has not started ends at once; a running
 * one is stopped by its host at the next check (cooperative, as chat).
 */
export async function cancelWorkOrder(tx: DbTx, scope: Scope, id: string) {
  authorize(scope, AGENTS_RUN);
  const row = await readWorkOrder(tx, scope, id);
  if (!(OPEN_STATUSES as readonly string[]).includes(row.status)) return workOrderView(row);
  const updated = await tx.agentWorkOrder.update({
    where: { id },
    data: {
      status: "canceled",
      errorCode: "AGENT_CANCELED",
      ...(row.status === "running" ? {} : { finishedAt: new Date() }),
    },
  });
  await audit(tx, scope, "agent_work_order.canceled", id, { agentId: row.agentId });
  return workOrderView(updated);
}

function allowSnapshotOf(row: WorkOrderRow) {
  return row.allow as ReturnType<typeof allowSnapshot>;
}

// These tools have domain-owned replay handling. Other attempted side effects
// can be investigated in a test run without repeating the original write.
const replayableCmsTools = new Set(["cms_draft_create", "cms_publish_propose"]);
export function workOrderRetryMode(row: WorkOrderRow, cmsReplay = true): WorkOrderRunMode | null {
  const result = row.result as { effectOutcomeUnknown?: boolean } | null;
  const unfinishedSchedule = row.origin === "schedule" && row.status === "succeeded" &&
    readWorkOrderDelivery(row.result)?.state === "blocked";
  if (!row.finishedAt || row.costUnknown || result?.effectOutcomeUnknown ||
    row.subjectType === "seo.content_brief" ||
    (!unfinishedSchedule && !["failed", "blocked", "canceled"].includes(row.status))) return null;
  // A test may inspect a failed schedule slot. A live manual retry must not
  // inherit the semantics of a dated production slot after it has passed.
  if (readNativeRun(row).mode === "test" || row.origin === "schedule") return "test";
  const steps = Array.isArray(row.steps) ? row.steps as Array<{ tool?: string; risk?: string }> : [];
  return steps.some((step) =>
    step.risk !== "R0_read" && (!cmsReplay || !replayableCmsTools.has(step.tool ?? "")),
  ) ? "test" : "live";
}

/** Starts a new native work order with the same activated version, goal and subject. */
export async function retryWorkOrder(tx: DbTx, scope: Scope, id: string, raw: unknown) {
  authorize(scope, AGENTS_RUN);
  const old = await readWorkOrder(tx, scope, id);
  assertAgentRunModules(scope, allowSnapshotOf(old).modules);
  if ((OPEN_STATUSES as readonly string[]).includes(old.status))
    throw new DomainError("AGENT_WORK_ORDER_OPEN", 409);
  const defaultMode = workOrderRetryMode(old);
  if (!defaultMode || !old.agentId || old.agentVersion === null)
    throw new DomainError("AGENT_WORK_ORDER_NOT_RETRYABLE", 409);
  const { requestId, mode, expectedActivationVersion } = nativeRetryInput.parse(raw);
  if (expectedActivationVersion !== undefined && expectedActivationVersion !== old.agentVersion)
    throw new DomainError("AGENT_VERSION_CHANGED", 409);
  return startManualWorkOrder(tx, scope, old.agentId, {
    requestId,
    mode: mode ?? defaultMode,
    expectedActivationVersion: old.agentVersion,
    goal: old.goal,
    ...(old.subjectType && old.subjectId ? { subject: { type: old.subjectType, id: old.subjectId } } : {}),
  }, { origin: "manual", retryOf: old });
}

/** What the API returns for a work order: never raw arguments (there are none stored). */
export function workOrderView(row: WorkOrderRow) {
  const requestedBy = row.requestedBy as Record<string, unknown>;
  const retryMode = workOrderRetryMode(row);
  const { mode, testTargetAt } = readNativeRun(row);
  return {
    id: row.id,
    agentId: row.agentId,
    agentVersion: row.agentVersion,
    origin: row.origin,
    originRef: row.originRef,
    mode,
    ...(mode === "test" && testTargetAt ? { testTargetAt } : {}),
    retryable: retryMode !== null,
    retryMode,
    subject: row.subjectType ? { type: row.subjectType, id: row.subjectId } : null,
    onBehalfOf: { sponsorUserId: row.sponsorUserId, requesterUserId: requestedBy?.requesterUserId ?? null },
    allow: row.allow,
    parentId: row.parentId,
    rootId: row.rootId,
    depth: row.depth,
    goal: row.goal,
    status: row.status,
    errorCode: row.errorCode,
    ceilingMicros: Number(row.ceilingMicros),
    spentMicros: Number(row.spentMicros),
    costUnknown: row.costUnknown,
    result: publicWorkOrderResult(row.result),
    steps: row.steps,
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

/**
 * Deletes the work orders about these subjects, their delegated children and
 * the agent runs that ran them (spans cascade), e.g. when Support deletes a
 * ticket or erases a contact (ADR 0021 Phase 2, plan §2.4 item 9). Runs in
 * the caller's project transaction; a work order still running ends without
 * a record. ActionRequests and reservations stay as recorded.
 */
export async function deleteWorkOrdersForSubject(
  tx: DbTx,
  scope: Pick<Scope, "workspaceId" | "projectId">,
  subjectType: string,
  subjectIds: readonly string[],
) {
  if (!subjectIds.length) return 0;
  const roots = await tx.agentWorkOrder.findMany({
    where: { workspaceId: scope.workspaceId, projectId: scope.projectId, subjectType, subjectId: { in: [...subjectIds] } },
    select: { id: true },
  });
  if (!roots.length) return 0;
  const rootIds = roots.map((r) => r.id);
  const tree = await tx.agentWorkOrder.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      OR: [{ id: { in: rootIds } }, { parentId: { in: rootIds } }, { rootId: { in: rootIds } }],
    },
    select: { id: true },
  });
  const ids = tree.map((r) => r.id);
  await tx.agentRun.deleteMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      subjectType: "agent_work_order",
      subjectId: { in: ids },
    },
  });
  const deleted = await tx.agentWorkOrder.deleteMany({
    where: { workspaceId: scope.workspaceId, projectId: scope.projectId, id: { in: ids } },
  });
  return deleted.count;
}
