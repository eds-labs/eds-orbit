import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { requireSpendMandate } from "../ai/spend-mandate.ts";
import {
  createActionRequest,
  mcpGrantStillProposes,
  type ActionDefinition,
  type ActionRequestRow,
} from "../governance/action-requests.ts";
import type { NativeToolContext } from "../mcp/native-tools.ts";
import type { McpPrincipal } from "../mcp/principal.ts";
import { mcpApproveUrl, mcpRequester } from "../mcp/proposals.ts";
import { AGENTS_SCOPE } from "../mcp/scopes.ts";
import { audit, data, DomainError, hash, update } from "../shared.ts";
import { actorScope } from "../tenancy/member-scope.ts";
import { agentModuleCatalog } from "./definitions/catalog.ts";
import {
  activateAgent,
  assertAgentActivation,
  assertAgentStatusChange,
  readVisibleAgent,
  setAgentStatus,
} from "./definitions/service.ts";
import {
  agentAccess,
  agentMcpProposalsEnabled,
  agentMcpRequirements,
  accessRequirements,
  type AgentMcpAccess,
} from "./mcp-access.ts";
import {
  assertAgentRunModules,
  assertManualWorkOrder,
  cancelWorkOrder,
  manualRunInput,
  OPEN_STATUSES,
  readWorkOrder,
  startManualWorkOrder,
} from "./work-orders/service.ts";

const version = z.int().positive();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const agentIdempotencyKey = z.string().min(1).max(128);

const lifecycle = z
  .strictObject({
    agentId: z.uuid(),
    expectedVersion: version,
    action: z.enum(["activate", "pause", "resume", "disable"]),
    configHash: digest.optional(),
  })
  .refine(
    (input) =>
      (input.action === "activate") === (input.configHash !== undefined),
    {
      path: ["configHash"],
    },
  );

const run = z
  .strictObject({
    action: z.enum(["start", "cancel", "retry"]),
    agentId: z.uuid().optional(),
    workOrderId: z.uuid().optional(),
    expectedActivationVersion: version.optional(),
    goal: manualRunInput.shape.goal,
    subject: manualRunInput.shape.subject,
  })
  .refine(
    (input) => {
      if (input.action === "start")
        return Boolean(
          input.agentId &&
          input.expectedActivationVersion &&
          !input.workOrderId,
        );
      return Boolean(
        input.workOrderId &&
        !input.agentId &&
        input.goal === undefined &&
        !input.subject &&
        (input.action === "retry") ===
          (input.expectedActivationVersion !== undefined),
      );
    },
    { path: ["action"] },
  );

export const lifecycleMcpInput = lifecycle.extend({
  projectId: z.uuid(),
  idempotencyKey: agentIdempotencyKey,
});
export const runMcpInput = run.extend({
  projectId: z.uuid(),
  idempotencyKey: agentIdempotencyKey,
});

const requesterSchema = z.strictObject({
  userId: z.string(),
  clientId: z.string(),
  grantId: z.string(),
});
const basePayload = z.strictObject({
  requester: requesterSchema,
  requirements: accessRequirements,
  keyHash: digest,
  argsHash: digest,
  requestedAt: z.iso.datetime(),
});

async function prepareLifecycle(
  tx: DbTx,
  scope: Scope,
  input: z.infer<typeof lifecycle>,
  access?: AgentMcpAccess,
) {
  const agent = await readVisibleAgent(tx, scope, input.agentId);
  const { active, draft, status } = agent.definition;
  const requirements = agentMcpRequirements(active, draft);
  if (access && !access.allows(requirements))
    throw new DomainError("AGENT_NOT_FOUND", 404);
  if (input.action === "activate") {
    await assertAgentActivation(tx, scope, input.agentId, {
      version: input.expectedVersion,
      configHash: input.configHash,
    });
  } else {
    await assertAgentStatusChange(tx, scope, input.agentId, input.action, {
      version: input.expectedVersion,
    });
  }
  const config = input.action === "activate" ? draft : active;
  return {
    requirements,
    operation: {
      agentId: input.agentId,
      agentName: (config ?? draft ?? active)!.name,
      action: input.action,
      version: input.expectedVersion,
      status,
      ...(input.configHash ? { draftHash: input.configHash } : {}),
      ...(config && (input.action === "activate" || input.action === "resume")
        ? {
            triggers: config.triggers,
            mode: config.mode,
            modules: config.modules,
            tools: config.tools,
            monthlyCeilingMicros: config.budget.monthlyCeilingMicros,
            ceilingMicros: config.budget.runCeilingMicros,
          }
        : {}),
    },
  };
}

async function prepareRun(
  tx: DbTx,
  scope: Scope,
  input: z.infer<typeof run>,
  access?: AgentMcpAccess,
) {
  const old = input.workOrderId
    ? await readWorkOrder(tx, scope, input.workOrderId)
    : null;
  const previous = old ? agentAccess.parse(old.allow) : null;
  if (previous && access && !access.allows(agentMcpRequirements(previous)))
    throw new DomainError("NOT_FOUND", 404);
  const agentId = input.agentId ?? old?.agentId;
  if (!agentId) throw new DomainError("AGENT_NOT_FOUND", 404);
  const visible = await readVisibleAgent(tx, scope, agentId);
  const requirements = agentMcpRequirements(
    previous,
    visible.definition.active,
    visible.definition.draft,
  );
  if (access && !access.allows(requirements))
    throw new DomainError("AGENT_NOT_FOUND", 404);
  if (previous) assertAgentRunModules(scope, previous.modules);

  if (input.action === "cancel" && old) {
    if (!(OPEN_STATUSES as readonly string[]).includes(old.status))
      throw new DomainError("AGENT_WORK_ORDER_CLOSED", 409);
    return {
      requirements,
      operation: {
        action: input.action,
        agentId,
        agentName: (visible.definition.active ?? visible.definition.draft)!
          .name,
        activationVersion: old.agentVersion,
        workOrderId: old.id,
        goal: old.goal,
        subject:
          old.subjectType && old.subjectId
            ? { type: old.subjectType, id: old.subjectId }
            : null,
        ceilingMicros: 0,
      },
    };
  }

  if (
    old &&
    (old.costUnknown || !["failed", "blocked", "canceled"].includes(old.status))
  )
    throw new DomainError("AGENT_WORK_ORDER_NOT_RETRYABLE", 409);

  const agent = await assertManualWorkOrder(tx, scope, agentId);
  const { active, activation } = agent.definition;
  if (activation.version !== input.expectedActivationVersion)
    throw new DomainError("AGENT_VERSION_CHANGED", 409);

  const mandate = await requireSpendMandate(tx, scope);
  if (
    !mandate.limits.approvedPaidTests ||
    mandate.limits.perRunBudgetMicros <= 0 ||
    Date.parse(mandate.limits.startAt) > Date.now() ||
    Date.parse(mandate.limits.endAt) <= Date.now()
  )
    throw new DomainError("BUDGET_NOT_APPROVED", 409);

  return {
    requirements,
    operation: {
      action: input.action,
      agentId,
      agentName: active.name,
      activationVersion: activation.version,
      ...(old ? { workOrderId: old.id } : {}),
      goal: old?.goal ?? input.goal ?? "",
      subject: old
        ? old.subjectType && old.subjectId
          ? { type: old.subjectType, id: old.subjectId }
          : null
        : (input.subject ?? null),
      ceilingMicros: active.budget.runCeilingMicros,
    },
  };
}

const lifecyclePayload = basePayload.extend({
  input: lifecycle,
  operationHash: digest,
  summary: z.record(z.string(), z.unknown()),
});
const runPayload = basePayload.extend({
  input: run,
  operationHash: digest,
  summary: z.record(z.string(), z.unknown()),
  ceilingMicros: z.int().nonnegative(),
});

export const lifecycleActionType = "platform.mcp.agent_lifecycle_propose";
export const runActionType = "platform.mcp.agent_run_propose";

export function agentProposalRequirements(type: string, payload: unknown) {
  if (type !== lifecycleActionType && type !== runActionType) return null;
  return basePayload.pick({ requirements: true }).parse({
    requirements: (payload as { requirements?: unknown } | null)?.requirements,
  }).requirements;
}

async function approvingActor(
  tx: DbTx,
  scope: Scope,
  payload: z.infer<typeof basePayload>,
) {
  if (
    !agentMcpProposalsEnabled() ||
    !(await mcpGrantStillProposes(
      payload.requester,
      scope,
      new Date(payload.requestedAt),
      payload.requirements,
    ))
  )
    throw new DomainError("MCP_GRANT_ENDED", 409);
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    payload.requester.userId,
  );
  if (!actor) throw new DomainError("ACTOR_MEMBERSHIP_REQUIRED", 403);
  const modules = await agentModuleCatalog(tx, actor);
  if (
    !payload.requirements.modules.every((id) =>
      modules.some(
        (module) => module.id === id && module.enabled && module.access,
      ),
    )
  )
    throw new DomainError("AGENT_PRINCIPAL_FORBIDDEN", 403);
  return actor;
}

async function saveResult(
  tx: DbTx,
  scope: Scope,
  row: ActionRequestRow,
  result: {
    agentId: string;
    version?: number;
    status: string;
    workOrderId?: string;
  },
) {
  await update(tx, scope, row, {
    ...data(row),
    status: "consumed",
    executionResult: result,
    consumedBy: { executionId: row.id, consumedAt: new Date().toISOString() },
  });
  await audit(tx, scope, "mcp.operation.executed", row.id, {
    actionType: data(row).actionType,
  });
}

const common = {
  approvalMode: "approval_required",
  deciderRole: "owner",
  policyRequired: false,
  mcpScopes: [AGENTS_SCOPE],
  ttlMs: 24 * 3600000,
} as const;

const lifecycleAction: ActionDefinition<z.infer<typeof lifecyclePayload>> = {
  ...common,
  riskClass: "G",
  get mcpProposable() {
    return agentMcpProposalsEnabled();
  },
  payload: lifecyclePayload,
  costCeilingMicros: () => 0,
  summary: (payload) => ({ operation: payload.summary }),
  async revalidate(tx, scope, payload) {
    const actor = await approvingActor(tx, scope, payload);
    const prepared = await prepareLifecycle(tx, actor, payload.input);
    if (hash(prepared) !== payload.operationHash)
      throw new DomainError("PROPOSED_CHANGE_OUTDATED", 409);
    await readVisibleAgent(tx, scope, payload.input.agentId);
  },
  async onApproved(tx, scope, row) {
    const { input } = lifecyclePayload.parse(data(row).payload);
    // In the native workflow the owner who activates is the sponsor.
    await tx.$executeRaw`SELECT set_config('app.user_id',${scope.userId},true)`;
    const saved =
      input.action === "activate"
        ? await activateAgent(tx, scope, input.agentId, {
            version: input.expectedVersion,
            configHash: input.configHash,
          })
        : await setAgentStatus(tx, scope, input.agentId, input.action, {
            version: input.expectedVersion,
          });
    await saveResult(tx, scope, row, {
      agentId: saved.id,
      version: saved.version,
      status: saved.definition.status,
    });
  },
};

const runAction: ActionDefinition<z.infer<typeof runPayload>> = {
  ...common,
  riskClass: "C1",
  get mcpProposable() {
    return agentMcpProposalsEnabled();
  },
  payload: runPayload,
  costCeilingMicros: (payload) => payload.ceilingMicros,
  summary: (payload) => ({ operation: payload.summary }),
  async revalidate(tx, scope, payload) {
    const actor = await approvingActor(tx, scope, payload);
    const prepared = await prepareRun(tx, actor, payload.input);
    if (
      hash(prepared) !== payload.operationHash ||
      prepared.operation.ceilingMicros !== payload.ceilingMicros
    )
      throw new DomainError("PROPOSED_CHANGE_OUTDATED", 409);
  },
  async onApproved(tx, scope, row) {
    const payload = runPayload.parse(data(row).payload);
    const actor = await approvingActor(tx, scope, payload);
    const operation = (await prepareRun(tx, actor, payload.input)).operation;
    await tx.$executeRaw`SELECT set_config('app.user_id',${actor.userId},true)`;
    const saved =
      operation.action === "cancel"
        ? await cancelWorkOrder(tx, actor, operation.workOrderId!)
        : await startManualWorkOrder(
            tx,
            actor,
            operation.agentId,
            {
              requestId: row.id,
              goal: operation.goal,
              subject: operation.subject ?? undefined,
            },
            {
              origin: "mcp",
              actionRequestId: row.id,
              ...(operation.workOrderId
                ? { originRef: operation.workOrderId }
                : {}),
            },
          );
    await saveResult(tx, actor, row, {
      agentId: operation.agentId,
      workOrderId: saved.id,
      status: saved.status,
    });
  },
};

export const agentMcpActionTypes = {
  [lifecycleActionType]: lifecycleAction,
  [runActionType]: runAction,
};

export const agentProposalOutput = z.strictObject({
  actionRequestId: z.uuid(),
  approveUrl: z.string(),
  status: z.string(),
  requiresApproval: z.boolean(),
  deduplicated: z.boolean(),
});

export async function proposeAgentOperation(
  tx: DbTx,
  scope: Scope,
  principal: McpPrincipal,
  access: AgentMcpAccess,
  ctx: NativeToolContext,
  args: z.infer<typeof lifecycleMcpInput> | z.infer<typeof runMcpInput>,
) {
  const { projectId, idempotencyKey, ...raw } = args;
  const isLifecycle = "expectedVersion" in raw;
  const actionType = isLifecycle ? lifecycleActionType : runActionType;
  const requester = mcpRequester(
    {
      tool: isLifecycle ? "agent_lifecycle_propose" : "agent_run_propose",
      userId: principal.userId,
      clientId: principal.clientId,
      grantId: principal.grantId,
      agentRunId: ctx.agentRunId,
    },
    projectId,
    raw,
  );
  const keyHash = hash({
    client: principal.clientId,
    user: principal.userId,
    idempotencyKey,
  });
  const old = await tx.entity.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId,
      kind: "action_requests",
      AND: [
        { data: { path: ["actionType"], equals: actionType } },
        { data: { path: ["payload", "keyHash"], equals: keyHash } },
      ],
    },
  });
  if (old) {
    const existing = data(old);
    if (
      !access.allows(accessRequirements.parse(existing.payload.requirements)) ||
      !(await mcpGrantStillProposes(
        requester,
        scope,
        old.createdAt,
        existing.payload.requirements,
      ))
    )
      throw new DomainError("MCP_TOOL_NOT_ALLOWED", 403);
    if (existing.payload.argsHash !== requester.argsHash)
      throw new DomainError("IDEMPOTENCY_KEY_CONFLICT", 409);
    const pending =
      existing.status === "pending" &&
      Date.parse(existing.expiresAt) > Date.now();
    return {
      actionRequestId: old.id,
      approveUrl: mcpApproveUrl(projectId),
      deduplicated: true,
      requiresApproval: pending,
      status: pending
        ? "pending_approval"
        : existing.status === "pending"
          ? "expired"
          : String(existing.status),
    };
  }

  const prepared = isLifecycle
    ? await prepareLifecycle(tx, scope, lifecycle.parse(raw), access)
    : await prepareRun(tx, scope, run.parse(raw), access);
  const requestedAt = new Date();
  if (
    !(await mcpGrantStillProposes(
      requester,
      scope,
      requestedAt,
      prepared.requirements,
    ))
  )
    throw new DomainError("MCP_TOOL_NOT_ALLOWED", 403);
  const row = await createActionRequest(tx, scope, {
    actionType,
    requestedBy: requester,
    payload: {
      requester: requesterSchema.parse({
        userId: requester.userId,
        clientId: requester.clientId,
        grantId: requester.grantId,
      }),
      requirements: prepared.requirements,
      keyHash,
      argsHash: requester.argsHash,
      input: raw,
      requestedAt: requestedAt.toISOString(),
      operationHash: hash(prepared),
      summary: prepared.operation,
      ...(isLifecycle
        ? {}
        : { ceilingMicros: prepared.operation.ceilingMicros }),
    },
  });
  return {
    actionRequestId: row.id,
    approveUrl: mcpApproveUrl(projectId),
    status: "pending_approval",
    requiresApproval: true,
    deduplicated: false,
  };
}
