import { agentDelivery } from "../../../../../../packages/schemas/src/agent-delivery.ts";
import { readWorkOrderDelivery } from "../../agents/work-orders/progress.ts";
import { z } from "zod";
import { scopedRead, type DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import { agentSchedulingView } from "../../../../../../packages/schemas/src/agent-scheduling.ts";
import {
  agentModuleCatalog,
  agentToolCatalog,
} from "../../agents/definitions/catalog.ts";
import {
  AgentDefinition,
  AgentStatus,
} from "../../agents/definitions/schema.ts";
import {
  agentVersion,
  agentVersions,
  agentView,
  createAgent,
  duplicateAgent,
  listAgents,
  maySeeAgent,
  parseConfig,
  readVisibleAgent,
  resolveAgentCreateConfig,
  updateAgentDraft,
} from "../../agents/definitions/service.ts";
import {
  agentAccess,
  agentMcpAccess,
  agentMcpEnabled,
  agentMcpProposalsEnabled,
  agentMcpRequirements,
  type AgentMcpAccess,
} from "../../agents/mcp-access.ts";
import {
  agentIdempotencyKey,
  agentProposalOutput,
  lifecycleMcpInput,
  proposeAgentOperation,
  runMcpInput,
} from "../../agents/mcp-operations.ts";
import { triggerableEvents } from "../../agents/triggers/declarations.ts";
import { visibleScheduleHistory } from "../../agents/triggers/scheduling-status.ts";
import {
  listInput,
  listWorkOrders,
  readWorkOrder,
  workOrderView,
} from "../../agents/work-orders/service.ts";
import { registeredAgentTemplates } from "../../modules/contributions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  AGENTS_MANAGE,
  AGENTS_READ,
  AGENTS_RUN,
  authorize,
} from "../../tenancy/permissions.ts";
import { userScoped } from "../../tenancy/scope.ts";
import type { NativeTool } from "../native-tools.ts";
import { projectScope, type McpPrincipal } from "../principal.ts";
import { AGENTS_SCOPE, MODULE_CONTENT_SCOPES } from "../scopes.ts";

const uuid = z.uuid();
const version = z.int().positive();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const base = z.strictObject({ projectId: uuid });
const target = base.extend({ agentId: uuid });
const readVersion = target.extend({ version: version.optional() });
const draftCreate = base
  .extend({
    templateKey: z.string().min(1).max(80).optional(),
    config: z.record(z.string(), z.unknown()).optional(),
    duplicateFromAgentId: uuid.optional(),
    idempotencyKey: agentIdempotencyKey,
  })
  .refine((input) =>
    input.duplicateFromAgentId
      ? !input.templateKey && !input.config
      : Boolean(input.templateKey || input.config),
  );
const draftUpdate = target.extend({
  expectedVersion: version,
  config: z.record(z.string(), z.unknown()),
  idempotencyKey: agentIdempotencyKey,
});
const workList = listInput.extend({
  projectId: uuid,
  limit: z.int().min(1).max(25).default(20),
});
const workGet = base.extend({ workOrderId: uuid });

const agentSummary = z.strictObject({
  id: uuid,
  name: z.string(),
  version,
  status: AgentStatus,
  templateKey: z.string().nullable(),
  activationVersion: version.nullable(),
  draftHash: digest.nullable(),
});
const draftReceipt = z.strictObject({
  agentId: uuid,
  version,
  status: AgentStatus,
  draftHash: digest.nullable(),
});
const workSummary = z.strictObject({
  id: uuid,
  agentId: uuid,
  agentVersion: version,
  status: z.string(),
  origin: z.string(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  errorCode: z.string().nullable(),
  ceilingMicros: z.number(),
  spentMicros: z.number(),
  costUnknown: z.boolean(),
  delivery: agentDelivery.optional(),
});

type Permission = Parameters<typeof authorize>[1];

function agentTool<Input extends typeof base>(spec: {
  name: string;
  description: string;
  risk: NativeTool["risk"];
  permission: Permission;
  inputSchema: Input;
  outputSchema: NativeTool["outputSchema"];
  unlockedRead?: true;
  run: (
    tx: DbTx,
    scope: Scope,
    access: AgentMcpAccess,
    args: z.infer<Input>,
    principal: McpPrincipal,
    ctx: Parameters<NativeTool["run"]>[2],
  ) => Promise<unknown>;
}): NativeTool {
  const proposing = spec.risk === "P_proposal";
  return {
    ...spec,
    mcpScopes: [AGENTS_SCOPE],
    available: proposing ? agentMcpProposalsEnabled : agentMcpEnabled,
    ...(proposing ? { proposal: true as const } : {}),
    async run(principal, raw, ctx) {
      const input = spec.inputSchema.parse(raw) as z.infer<Input>;
      ctx.setAuditProject(input.projectId);
      const scope = await projectScope(principal, input.projectId);
      authorize(scope, spec.permission);
      return ctx.withProjectSlot(scope.projectId, async () => {
        await ctx.startRun(scope.projectId);
        async function runWithAccess(tx: DbTx) {
          return spec.run(
            tx,
            scope,
            await agentMcpAccess(tx, scope, principal),
            input,
            principal,
            ctx,
          );
        }
        return spec.unlockedRead
          ? scopedRead(scope.workspaceId, scope.projectId, runWithAccess, undefined, { consistent: true })
          : userScoped(scope, runWithAccess);
      });
    },
  };
}

function checkConfigs(
  access: AgentMcpAccess,
  definition: Pick<AgentDefinition, "active" | "draft">,
) {
  return access.allows(
    agentMcpRequirements(definition.active, definition.draft),
  );
}

async function visibleAgent(
  tx: DbTx,
  scope: Scope,
  access: AgentMcpAccess,
  id: string,
) {
  const agent = await readVisibleAgent(tx, scope, id);
  if (!checkConfigs(access, agent.definition))
    throw new DomainError("AGENT_NOT_FOUND", 404);
  return agent;
}

function allowedRun(access: AgentMcpAccess, order: { allow: unknown }) {
  const snapshot = agentAccess.safeParse(order.allow);
  return snapshot.success && access.allows(agentMcpRequirements(snapshot.data));
}

function summarizeRun(order: ReturnType<typeof workOrderView>) {
  const delivery = readWorkOrderDelivery(order.result);
  return {
    id: order.id,
    agentId: order.agentId,
    agentVersion: order.agentVersion,
    status: order.status,
    origin: order.origin,
    errorCode: order.errorCode,
    ceilingMicros: order.ceilingMicros,
    spentMicros: order.spentMicros,
    costUnknown: order.costUnknown,
    ...(delivery ? { delivery } : {}),
    startedAt: order.startedAt?.toISOString() ?? null,
    finishedAt: order.finishedAt?.toISOString() ?? null,
    createdAt: order.createdAt.toISOString(),
  };
}

async function draftWrite(
  tx: DbTx,
  scope: Scope,
  access: AgentMcpAccess,
  principal: McpPrincipal,
  operation: "create" | "update",
  input: z.infer<typeof draftCreate> | z.infer<typeof draftUpdate>,
  save: () => Promise<Awaited<ReturnType<typeof readVisibleAgent>>>,
) {
  const { idempotencyKey, ...args } = input;
  const keyHash = hash({
    operation,
    client: principal.clientId,
    key: idempotencyKey,
  });
  const argsHash = hash(args);
  // The scoped transaction already locks this project. The small audit
  // receipt is atomic with the write, and stores only digests and IDs.
  const prior = await tx.auditEvent.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      action: "mcp.agent_draft_saved",
      actorId: scope.userId,
      metadata: { path: ["keyHash"], equals: keyHash },
    },
  });
  if (prior) {
    await visibleAgent(tx, scope, access, prior.resourceId);
    const { argsHash: priorHash, result } = z
      .object({ argsHash: digest, result: draftReceipt })
      .parse(prior.metadata);
    if (priorHash !== argsHash)
      throw new DomainError("IDEMPOTENCY_KEY_CONFLICT", 409);
    return { ...result, deduplicated: true };
  }
  const saved = agentView(await save());
  const result = {
    agentId: saved.id,
    version: saved.version,
    status: saved.status,
    draftHash: saved.draftHash,
  };
  await audit(tx, scope, "mcp.agent_draft_saved", saved.id, {
    keyHash,
    argsHash,
    result,
  });
  return { ...result, deduplicated: false };
}

const read = "R0_read";
const write = "W0_internal";
const proposal = "P_proposal";
const schemaVersion = 1 as const;
const object = z.record(z.string(), z.unknown());
const listResult = (shape: z.ZodType) =>
  z.strictObject({ schemaVersion: z.literal(1), items: z.array(shape) });
const draftResult = draftReceipt.extend({ deduplicated: z.boolean() });

export const agentTools: readonly NativeTool[] = [
  agentTool({
    name: "agent_catalog",
    risk: read,
    permission: AGENTS_READ,
    inputSchema: base,
    description:
      "List available configured-agent templates, tools, modules and event triggers in a project. Template defaults can be used to prepare a draft. Use the same permissions as the Orbit agent builder.",
    outputSchema: z.strictObject({
      schemaVersion: z.literal(1),
      templates: z.array(object),
      tools: z.array(object),
      modules: z.array(z.string()),
      events: z.array(object),
    }),
    async run(tx, scope, access) {
      const allowsModule = (module: string) =>
        module === "platform" ||
        access.allows({
          modules: [module],
          scopes: MODULE_CONTENT_SCOPES[module]
            ? [MODULE_CONTENT_SCOPES[module]]
            : [],
        });
      const tools = (await agentToolCatalog(tx, scope)).filter(
        (tool) =>
          allowsModule(tool.module) &&
          access.allows(
            agentMcpRequirements({ modules: [], tools: [tool.name] }),
          ),
      );
      const templates = registeredAgentTemplates()
        .filter(
          (template) =>
            allowsModule(template.module) &&
            access.allows(
              agentMcpRequirements({
                modules: template.defaults.modules ?? [],
                tools: template.defaults.tools ?? [],
              }),
            ),
        )
        .map(({ key, module, title, summary, defaults, guard }) => ({
          key,
          module,
          title,
          summary,
          defaults,
          guard,
        }));
      const modules = (await agentModuleCatalog(tx, scope))
        .filter(
          (module) =>
            module.enabled && module.access && allowsModule(module.id),
        )
        .map((module) => module.id);
      return {
        schemaVersion,
        templates,
        tools,
        modules,
        events: triggerableEvents().filter((event) =>
          allowsModule(event.module),
        ),
      };
    },
  }),
  agentTool({
    name: "agent_list",
    risk: read,
    permission: AGENTS_READ,
    inputSchema: base,
    description:
      "List summaries of configured agents in the granted project, newest first. Use agent_get for an agent configuration.",
    outputSchema: listResult(agentSummary),
    async run(tx, scope, access) {
      const items = (await listAgents(tx, scope))
        .filter((agent) => checkConfigs(access, agent))
        .map((agent) => ({
          id: agent.id,
          name: agent.name,
          version: agent.version,
          status: agent.status,
          draftHash: agent.draftHash,
          activationVersion: agent.activation?.version ?? null,
          templateKey: (agent.draft ?? agent.active)?.templateKey ?? null,
        }));
      return { schemaVersion, items };
    },
  }),
  agentTool({
    name: "agent_get",
    risk: read,
    permission: AGENTS_READ,
    inputSchema: readVersion,
    description:
      "Read a configured agent's active configuration, working draft and version history. Specify version to read one historical definition.",
    outputSchema: z.strictObject({
      schemaVersion: z.literal(1),
      agent: object,
      versions: z.array(object),
    }),
    async run(tx, scope, access, args) {
      const agent = await visibleAgent(tx, scope, access, args.agentId);
      if (args.version !== undefined) {
        const historical = await agentVersion(
          tx,
          scope,
          agent.id,
          args.version,
        );
        const definition = AgentDefinition.parse(historical.definition);
        if (
          !maySeeAgent(scope, definition) ||
          !checkConfigs(access, definition)
        )
          throw new DomainError("AGENT_NOT_FOUND", 404);
        return {
          schemaVersion,
          agent: agentView({ id: agent.id, version: args.version, definition }),
          versions: [],
        };
      }
      return {
        schemaVersion,
        agent: agentView(agent),
        versions: await agentVersions(tx, scope, agent.id, (definition) =>
          checkConfigs(access, definition),
        ),
      };
    },
  }),
  agentTool({
    name: "agent_schedule_get",
    unlockedRead: true,
    risk: read,
    permission: AGENTS_READ,
    inputSchema: target.extend({
      before: z.iso.datetime().optional(),
      limit: z.int().min(1).max(25).default(20),
    }),
    description:
      "Read an agent's lifecycle, scheduler readiness, next slot, overdue status and recent slot decisions. Use nextCursor as before for older history.",
    outputSchema: agentSchedulingView.extend({ schemaVersion: z.literal(1) }),
    async run(tx, scope, access, args) {
      const agent = agentView(await visibleAgent(tx, scope, access, args.agentId));
      const history = await visibleScheduleHistory(tx, scope, agent, args, (definition) => checkConfigs(access, definition));
      return { schemaVersion, ...history };
    },
  }),
  agentTool({
    name: "agent_draft_create",
    risk: write,
    permission: AGENTS_MANAGE,
    inputSchema: draftCreate,
    description:
      "Save an inactive configured-agent draft from a template and/or configuration, or duplicate an existing agent using duplicateFromAgentId. A draft never starts by saving it.",
    outputSchema: draftResult,
    run(tx, scope, access, args, principal) {
      return draftWrite(
        tx,
        scope,
        access,
        principal,
        "create",
        args,
        async () => {
          if (args.duplicateFromAgentId) {
            await visibleAgent(tx, scope, access, args.duplicateFromAgentId);
            return duplicateAgent(tx, scope, args.duplicateFromAgentId);
          }
          const config = resolveAgentCreateConfig({
            templateKey: args.templateKey,
            config: args.config,
          });
          if (!access.allows(agentMcpRequirements(config)))
            throw new DomainError("MCP_TOOL_NOT_ALLOWED", 403);
          if (config.delegateTo.length)
            for (const id of config.delegateTo)
              await visibleAgent(tx, scope, access, id);
          return createAgent(tx, scope, { config });
        },
      );
    },
  }),
  agentTool({
    name: "agent_draft_update",
    risk: write,
    permission: AGENTS_MANAGE,
    inputSchema: draftUpdate,
    description:
      "Replace a configured agent's working draft with a complete configuration based on expectedVersion from agent_get. Saving leaves the running version as it is.",
    outputSchema: draftResult,
    run(tx, scope, access, args, principal) {
      return draftWrite(
        tx,
        scope,
        access,
        principal,
        "update",
        args,
        async () => {
          await visibleAgent(tx, scope, access, args.agentId);
          const config = parseConfig(args.config);
          if (!access.allows(agentMcpRequirements(config)))
            throw new DomainError("MCP_TOOL_NOT_ALLOWED", 403);
          for (const id of config.delegateTo)
            await visibleAgent(tx, scope, access, id);
          return updateAgentDraft(tx, scope, args.agentId, {
            version: args.expectedVersion,
            config,
          });
        },
      );
    },
  }),
  agentTool({
    name: "agent_lifecycle_propose",
    risk: proposal,
    permission: AGENTS_MANAGE,
    inputSchema: lifecycleMcpInput,
    description:
      "Request owner approval in Orbit to activate, pause, resume or disable a configured agent. Activation needs configHash from agent_get (draftHash). All actions need expectedVersion and an idempotency key.",
    outputSchema: agentProposalOutput,
    run(tx, scope, access, args, principal, ctx) {
      return proposeAgentOperation(tx, scope, principal, access, ctx, args);
    },
  }),
  agentTool({
    name: "agent_run_list",
    risk: read,
    permission: AGENTS_READ,
    inputSchema: workList,
    description:
      "List configured-agent executions, optionally filtered by agentId and status. Follow nextCursor to page results.",
    outputSchema: listResult(workSummary).extend({
      nextCursor: uuid.nullable(),
    }),
    async run(tx, scope, access, { projectId: _projectId, ...args }) {
      if (args.agentId) await visibleAgent(tx, scope, access, args.agentId);
      if (
        args.cursor &&
        !allowedRun(access, await readWorkOrder(tx, scope, args.cursor))
      )
        throw new DomainError("NOT_FOUND", 404);
      const { items, nextCursor } = await listWorkOrders(
        tx,
        scope,
        args,
        (row) => allowedRun(access, row),
      );
      return { schemaVersion, items: items.map(summarizeRun), nextCursor };
    },
  }),
  agentTool({
    name: "agent_run_get",
    risk: read,
    permission: AGENTS_READ,
    inputSchema: workGet,
    description:
      "Read one configured-agent execution, including status, error, spend and the bounded outcome summary.",
    outputSchema: z.strictObject({
      schemaVersion: z.literal(1),
      workOrder: workSummary.extend({
        goal: z.string(),
        subject: z
          .strictObject({ type: z.string(), id: z.string() })
          .nullable(),
        summary: z.string().nullable(),
      }),
    }),
    async run(tx, scope, access, args) {
      const row = await readWorkOrder(tx, scope, args.workOrderId);
      if (!allowedRun(access, row)) throw new DomainError("NOT_FOUND", 404);
      const order = workOrderView(row);
      const parsed = z
        .object({ summary: z.string().max(8000) })
        .safeParse(order.result);
      return {
        schemaVersion,
        workOrder: {
          ...summarizeRun(order),
          goal: order.goal,
          subject: order.subject,
          summary: parsed.success ? parsed.data.summary : null,
        },
      };
    },
  }),
  agentTool({
    name: "agent_run_propose",
    risk: proposal,
    permission: AGENTS_RUN,
    inputSchema: runMcpInput,
    description:
      "Request owner approval in Orbit to start, cancel or retry a configured-agent execution. A start needs agentId and expectedActivationVersion. Cancel uses workOrderId. Retry uses workOrderId and expectedActivationVersion. Nothing is queued or canceled before approval.",
    outputSchema: agentProposalOutput,
    run(tx, scope, access, args, principal, ctx) {
      return proposeAgentOperation(tx, scope, principal, access, ctx, args);
    },
  }),
];
