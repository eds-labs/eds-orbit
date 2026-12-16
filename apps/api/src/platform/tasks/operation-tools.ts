/** Module-owned typed adapters: service calls stay inside their native transaction. */
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import {
  defineTool,
  type ToolCatalogEntry,
  type ToolContext,
  type ToolFeature,
  type ToolImage,
} from "../../modules/agents/tools/registry.ts";
import {
  createActionRequest,
  currentActionRequestStatus,
  decideActionRequest,
  type ActionDefinition,
  type ActionRequirement,
  type AgentMandateTerms,
  type RequestedBy,
  type RiskClass,
} from "../../modules/action-requests.ts";
import { approveUnderMandate } from "../governance/authorization.ts";
import { agentMandatesEnabled } from "../governance/agent-mandates.ts";
import { userScoped } from "../tenancy/scope.ts";
import { agentRequester } from "../agents/principal.ts";
import { actorScope } from "../tenancy/member-scope.ts";
import { moduleScope } from "../tenancy/module-roles.ts";
import { authorize, can, PROJECT_OWN } from "../tenancy/permissions.ts";
import { enabledModules } from "../modules/enforcement.ts";
import { audit, data, DomainError, entity, hash, update } from "../shared.ts";
import {
  mcpRequester,
  mcpProposalOrigin,
  mcpApproveUrl,
} from "../mcp/proposals.ts";
import { moduleAvailable } from "../modules/contributions.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";

type Operation = {
  name: string;
  module: string;
  description: string;
  input: z.ZodObject;
  permission: PermissionDef;
  sensitive?: boolean;
  /**
   * Offers the operation to configured agents (ADR 0021) with this builder
   * catalogue entry. A reviewed decision per operation, like `mandate`.
   */
  agent?: ToolCatalogEntry;
  /**
   * Extra explicit MCP content scopes (all required), e.g. a finance scope.
   * `sensitive` keeps meaning `orbit:support`.
   */
  mcpScopes?: readonly string[];
  /**
   * Content-free summary for the native approval renderer (ids only); a
   * module whose renderer shows the exact package gets the stored
   * `approvalContext` as well.
   */
  summary?(args: any, context?: any): Record<string, unknown>;
  /** Reads currently authorized evidence to render only in the native inbox. */
  nativeOperationFields?(
    tx: DbTx,
    scope: Scope,
    args: any,
  ): Promise<Record<string, unknown>>;
  /**
   * The operation's risk class (ADR 0008 §1), stated per operation; read
   * operations ignore it. Proposals record it, and the approvals list
   * explains it (internal, paid, external, public, governance).
   */
  riskClass?: RiskClass;
  /**
   * Marks the operation as one an owner may cover with an agent mandate
   * (ADR 0019); only internal classes. `check` receives the arguments.
   */
  mandate?: {
    maxCostMicrosPerAction: number;
    options?: Record<string, readonly string[]>;
    /** `context` is the stored server-side `approvalContext`, when the operation has one. */
    check?(args: any, terms: AgentMandateTerms, context?: unknown): string[];
    rightsTerms?(tx: DbTx, scope: Scope): Promise<Record<string, unknown>>;
  };
  /** Code-owned, default-off standing authorization for this owner's MCP calls only. */
  ownerMcpAutoApproval?(
    tx: DbTx,
    scope: Scope,
    args: any,
  ): Promise<{ inboxId: string; inboxVersion: number } | null>;
  mcpProjectRequired?: boolean;
  /**
   * Who decides the request; default the owner. Project management uses
   * "editor", so a member may approve their own assistant's proposal
   * (ADR 0016 D-7).
   */
  deciderRole?: "owner" | "editor";
  /** The feature that lists the tool; default the MCP 2.0 tasks feature. */
  feature?: ToolFeature;
  /** Whether MCP clients may propose it now; default with MCP 2.0 tasks. */
  proposable?: () => boolean;
  /** False for a tool only outside clients use: the assistant never offers it. */
  assistant?: boolean;
  /** False when the change spends nothing and needs no active policy. */
  policyRequired?: boolean;
  /** What must be active to propose it (ADR 0015); see ActionDefinition. */
  requires?: readonly ActionRequirement[];
  output?: z.ZodType;
  /** Read tools: images of the result for outside clients (MCP calls only). */
  images?(tx: DbTx, scope: Scope, result: any): Promise<ToolImage[]>;
  validate?(tx: DbTx, scope: Scope, args: any): Promise<void>;
  approvalContext?(tx: DbTx, scope: Scope, args: any): Promise<unknown>;
  revalidateContext?(
    tx: DbTx,
    scope: Scope,
    args: any,
    saved: unknown,
  ): Promise<void>;
  executionResult?(tx: DbTx, scope: Scope, saved: any): Promise<unknown>;
  spendCeiling?(tx: DbTx, scope: Scope, args: any, context?: unknown): Promise<number>;
  run(
    tx: DbTx,
    scope: Scope,
    args: any,
    requester?: RequestedBy,
    request?: ApprovedRequest,
  ): Promise<unknown>;
};
/** The approved request an operation runs for, with the mandate that approved it. */
export type ApprovedRequest = {
  actionRequestId: string;
  costCeilingMicros: number;
  approvalContext?: unknown;
  mandate: { id: string; version: number } | null;
};
/** Model strict schemas use null for omitted optional fields; native service schemas retain defaults. */
function modelField(value: z.ZodType): z.ZodType {
  if (value instanceof z.ZodOptional)
    return modelField(value.unwrap() as z.ZodType)
      .nullable()
      .optional();
  if (value instanceof z.ZodDefault)
    return modelField(value.unwrap() as z.ZodType)
      .nullable()
      .optional();
  if (value instanceof z.ZodNullable)
    return modelField(value.unwrap() as z.ZodType).nullable();
  if (value instanceof z.ZodString)
    return value.clone({ ...value.def, checks: [] });
  if (value instanceof z.ZodArray)
    return z.array(modelField(value.element as z.ZodType));
  if (value instanceof z.ZodObject) return modelParameters(value);
  return value;
}
/** The model-facing strict parameters of a service schema (nullable optionals, no string checks). */
export function modelParameters(input: z.ZodObject) {
  return z
    .object(
      Object.fromEntries(
        Object.entries(input.shape).map(([key, value]) => [
          key,
          modelField(value as z.ZodType),
        ]),
      ) as z.ZodRawShape,
    )
    .strict();
}
function normalizeServiceValue(schema: z.ZodType, raw: unknown): unknown {
  if (raw === null && schema.isOptional() && !schema.isNullable())
    return undefined;
  if (raw === null) return raw;
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodDefault ||
    schema instanceof z.ZodNullable
  )
    return normalizeServiceValue(schema.unwrap() as z.ZodType, raw);
  if (schema instanceof z.ZodArray && Array.isArray(raw))
    return raw.map((v) =>
      normalizeServiceValue(schema.element as z.ZodType, v),
    );
  if (
    schema instanceof z.ZodObject &&
    raw &&
    typeof raw === "object" &&
    !Array.isArray(raw)
  ) {
    return Object.fromEntries(
      Object.entries(raw).flatMap(([key, value]) => {
        const field = schema.shape[key] as z.ZodType | undefined;
        const parsed = field ? normalizeServiceValue(field, value) : value;
        return parsed === undefined ? [] : [[key, parsed]];
      }),
    );
  }
  return raw;
}
/** Model arguments read back through the service schema (nulls dropped, every check applied). */
export function serviceArgs(input: z.ZodObject, raw: unknown) {
  return input.parse(normalizeServiceValue(input, raw));
}

const envelope = z
  .object({ schemaVersion: z.literal(1), result: z.unknown() })
  .strict();
const proposalOutput = z
  .object({
    actionRequestId: z.string(),
    deduplicated: z.boolean(),
    approveUrl: z.string(),
    status: z.string(),
    requiresApproval: z.boolean(),
    // Who approved it: a person, the Support inbox rule or an agent mandate.
    approvedBy: z.enum(["person", "inbox_setting", "mandate"]).optional(),
    result: z.unknown().optional(),
  })
  .strict();
async function check(tx: DbTx, scope: Scope, op: Pick<Operation, "module" | "permission">) {
  // Platform operations belong to no switchable module.
  if (op.module === "platform") return authorize(scope, op.permission);
  if (
    !moduleAvailable(op.module) ||
    !((await enabledModules(tx, scope))?.has(op.module) ?? true)
  )
    throw new DomainError("MODULE_DISABLED", 404);
  authorize(scope, op.permission);
}
export const mcp2Enabled = () => loadConfig().ORBIT_MCP_TASKS === "true";

/** The extra MCP scopes an operation's tool and action type require. */
function contentScopes(
  op: Pick<Operation, "sensitive" | "mcpScopes">,
): { mcpScopes?: readonly string[] } {
  const scopes = [
    ...(op.sensitive ? ["orbit:support"] : []),
    ...(op.mcpScopes ?? []),
  ];
  return scopes.length ? { mcpScopes: scopes } : {};
}

type ReadOperation<Prepared> = Omit<Operation, "run"> & {
  /** Optional authorized read preflight outside the project transaction. */
  prepare?(scope: Scope, args: any): Promise<Prepared>;
  openWorld?: true;
  run(
    tx: DbTx,
    scope: Scope,
    args: any,
    prepared?: Prepared,
    channel?: ToolContext["channel"],
  ): Promise<unknown>;
};

export function readOperation<Prepared = undefined>(op: ReadOperation<Prepared>) {
  return defineTool({
    name: op.name,
    namespace: op.module,
    mcpProjectRequired: op.mcpProjectRequired,
    description: op.description,
    parameters: modelParameters(op.input),
    risk: "R0_read",
    permission: op.permission,
    exposure: { assistant: op.assistant ?? true, mcp: true, ...(op.agent ? { agent: true } : {}) },
    ...(op.agent ? { catalog: op.agent } : {}),
    outputSchema: op.output ? envelope.extend({ result: op.output }) : envelope,
    deferLoading: true,
    feature: op.feature ?? "mcp_tasks",
    ...contentScopes(op),
    ...(op.openWorld ? { openWorld: true as const } : {}),
    async execute(ctx, raw) {
      const args = serviceArgs(op.input, raw);
      let prepared: Prepared | undefined;
      if (op.prepare) {
        await userScoped(ctx.scope, (tx) => check(tx, ctx.scope, op));
        prepared = await op.prepare(ctx.scope, args);
      }
      const { result, images } = await userScoped(ctx.scope, async (tx) => {
        await check(tx, ctx.scope, op);
        const result = await op.run(tx, ctx.scope, args, prepared, ctx.channel);
        return {
          result,
          images:
            op.images && ctx.channel?.kind === "mcp"
              ? await op.images(tx, ctx.scope, result)
              : [],
        };
      });
      const serialized = JSON.parse(JSON.stringify(result));
      return {
        output: {
          schemaVersion: 1,
          result: op.output ? op.output.parse(serialized) : serialized,
        },
        cards: [],
        ...(images.length ? { images } : {}),
      };
    },
  });
}

export function approvedOperation(
  op: Operation & { riskClass: RiskClass },
) {
  const actionType = `${op.module}.mcp.${op.name}`;
  const input = op.input
    .extend({ idempotencyKey: z.string().min(1).max(128) })
    .strict();
  const payload = z
    .object({
      actorId: z.string(),
      args: z.unknown(),
      idempotencyKey: z.string(),
      ceilingMicros: z.number().int().nonnegative(),
      approvalContext: z.unknown().optional(),
    })
    .strict();
  const action: ActionDefinition<z.infer<typeof payload>> = {
    riskClass: op.riskClass!,
    approvalMode: "approval_required",
    ...(op.mandate
      ? {
          mandate: {
            maxCostMicrosPerAction: op.mandate.maxCostMicrosPerAction,
            ...(op.mandate.options ? { options: op.mandate.options } : {}),
            ...(op.mandate.rightsTerms
              ? { rightsTerms: op.mandate.rightsTerms }
              : {}),
            // Unreadable stored args are outside every mandate.
            check: (p: z.infer<typeof payload>, terms: AgentMandateTerms) => {
              const args = op.input.safeParse(p.args);
              if (!args.success) return ["PAYLOAD_NOT_COVERED"];
              return op.mandate!.check?.(args.data, terms, p.approvalContext) ?? [];
            },
          },
        }
      : {}),
    deciderRole: op.deciderRole ?? "owner",
    // Editor-decided operations come from outside clients or the assistant:
    // the approvals list shows them to the members who may decide.
    ...(op.deciderRole === "editor" ? { inbox: "editors" as const } : {}),
    get mcpProposable() {
      return (op.proposable ?? mcp2Enabled)();
    },
    ...(op.policyRequired === false ? { policyRequired: false } : {}),
    ...(op.requires ? { requires: op.requires } : {}),
    ...contentScopes(op),
    ttlMs: 24 * 3600000,
    payload,
    costCeilingMicros: (p) => p.ceilingMicros,
    ...(op.summary
      ? {
          // A stored request with unreadable args must not break the list.
          summary: (p: z.infer<typeof payload>) => {
            const args = op.input.safeParse(p.args);
            return args.success ? op.summary!(args.data, p.approvalContext) : {};
          },
        }
      : {}),
    ...(op.nativeOperationFields
      ? {
          async nativeOperationFields(
            tx: DbTx,
            scope: Scope,
            p: z.infer<typeof payload>,
          ) {
            const args = op.input.safeParse(p.args);
            return args.success
              ? op.nativeOperationFields!(tx, scope, args.data)
              : {};
          },
        }
      : {}),
    async revalidate(tx, scope, p) {
      const actor = await actorScope(
        scope.workspaceId,
        scope.projectId,
        p.actorId,
      );
      if (!actor) throw new DomainError("ACTOR_MEMBERSHIP_REQUIRED", 403);
      await check(tx, moduleScope(actor, op.module), op);
      const args = op.input.parse(p.args);
      await op.validate?.(tx, moduleScope(actor, op.module), args);
      await op.revalidateContext?.(
        tx,
        moduleScope(actor, op.module),
        args,
        p.approvalContext,
      );
      if (
        op.spendCeiling &&
        (await op.spendCeiling(tx, moduleScope(actor, op.module), p.args)) >
          p.ceilingMicros
      )
        throw new DomainError("COST_CEILING_CHANGED", 409);
    },
    ...(op.executionResult
      ? {
          executionResult: (tx: DbTx, scope: Scope, row: any) =>
            op.executionResult!(
              tx,
              moduleScope(scope, op.module),
              data(row).executionResult,
            ),
        }
      : {}),
    async onApproved(tx, scope, row) {
      const p = payload.parse(data(row).payload);
      const actor = await actorScope(
        scope.workspaceId,
        scope.projectId,
        p.actorId,
      );
      if (!actor) throw new DomainError("ACTOR_MEMBERSHIP_REQUIRED", 403);
      const asModule = moduleScope(actor, op.module);
      await check(tx, asModule, op);
      // A configured agent's proposal also needs its requester's current
      // rights (ADR 0021 §2): the sponsor is the actor checked above.
      const by = data(row).requestedBy;
      if (by?.kind === "agent" && by.requesterUserId && by.requesterUserId !== actor.userId) {
        const requester = await actorScope(
          scope.workspaceId,
          scope.projectId,
          String(by.requesterUserId),
        );
        if (!requester) throw new DomainError("ACTOR_MEMBERSHIP_REQUIRED", 403);
        await check(tx, moduleScope(requester, op.module), op);
      }
      await tx.$executeRaw`SELECT set_config('app.user_id',${actor.userId},true)`;
      const args = op.input.parse(p.args);
      await op.validate?.(tx, asModule, args);
      await op.revalidateContext?.(tx, asModule, args, p.approvalContext);
      const auth = data(row).authorization;
      const result = await op.run(tx, asModule, args, data(row).requestedBy, {
        actionRequestId: row.id,
        costCeilingMicros: p.ceilingMicros,
        approvalContext: p.approvalContext,
        mandate:
          auth?.mode === "auto_within_policy"
            ? { id: String(auth.mandateId), version: Number(auth.mandateVersion) }
            : null,
      });
      await update(tx, asModule, row, {
        ...data(row),
        status: "consumed",
        executionResult: JSON.parse(JSON.stringify(result)),
        consumedBy: {
          executionId: row.id,
          consumedAt: new Date().toISOString(),
        },
      });
      await audit(tx, asModule, "mcp.operation.executed", row.id, {
        tool: op.name,
      });
    },
  };
  const tool = defineTool({
    name: op.name,
    namespace: op.module,
    mcpProjectRequired: op.mcpProjectRequired,
    description:
      op.description +
      (op.ownerMcpAutoApproval
        ? " Sends without another Orbit approval only when the owner has enabled direct MCP replies for the ticket inbox and makes the call personally through MCP; otherwise saves an owner approval request. Read requiresApproval/status and the delivery receipt; queued does not mean delivered. Retry with the same idempotencyKey."
        : // Worded by the switch at start, so tool definitions stay as before while it is off.
          op.mandate && agentMandatesEnabled()
          ? " Runs without another approval only when the owner has granted an agent mandate for this action that covers the caller and its limits; otherwise saves an exact owner approval request. Read requiresApproval/status. Retry with the same idempotencyKey."
          : op.deciderRole === "editor"
          ? " Saves an exact approval request an owner or editor decides; executes only after approval in Orbit. Retry with the same idempotencyKey."
          : " Saves an exact owner approval request; executes only after approval in Orbit. Retry with the same idempotencyKey."),
    parameters: modelParameters(input),
    risk: "P_proposal",
    permission: op.permission,
    feature: op.feature ?? "mcp_tasks",
    mcpProposable: () => (op.proposable ?? mcp2Enabled)(),
    deferLoading: true,
    exposure: { assistant: op.assistant ?? true, mcp: true, ...(op.agent ? { agent: true } : {}) },
    ...(op.agent ? { catalog: op.agent } : {}),
    outputSchema: proposalOutput,
    ...(op.ownerMcpAutoApproval
      ? { openWorld: true as const, mcpDirectEffect: true as const }
      : {}),
    ...contentScopes(op),
    async execute(ctx: ToolContext, raw: unknown) {
      const { idempotencyKey, ...args } = serviceArgs(input, raw);
      const requester: RequestedBy = ctx.channel
        ? mcpRequester(mcpProposalOrigin(ctx, op.name), ctx.scope.projectId, {
            args,
            idempotencyKey,
          })
        : ctx.principal
          ? agentRequester(ctx.principal, ctx.runId)
          : { kind: "agent", userId: ctx.scope.userId, agentRunId: ctx.runId };
      return userScoped(ctx.scope, async (tx) => {
        await check(tx, ctx.scope, op);
        const old = await tx.entity.findFirst({
          where: {
            projectId: ctx.scope.projectId,
            kind: "action_requests",
            AND: [
              { data: { path: ["actionType"], equals: actionType } },
              {
                data: {
                  path: ["payload", "actorId"],
                  equals: ctx.scope.userId,
                },
              },
              {
                data: {
                  path: ["payload", "idempotencyKey"],
                  equals: String(idempotencyKey),
                },
              },
              ...(requester.kind === "mcp"
                ? [
                    {
                      data: {
                        path: ["requestedBy", "clientId"],
                        equals: requester.clientId,
                      },
                    },
                  ]
                : []),
            ],
          },
        });
        if (old && hash(data(old).payload.args) !== hash(args))
          throw new DomainError("IDEMPOTENCY_KEY_CONFLICT", 409);
        if (!old) await op.validate?.(tx, ctx.scope, args);
        const approvalContext =
          !old && op.approvalContext
            ? await op.approvalContext(tx, ctx.scope, args)
            : undefined;
        let row =
          old ??
          (await createActionRequest(tx, ctx.scope, {
            actionType,
            payload: {
              actorId: ctx.scope.userId,
              args,
              idempotencyKey,
              ...(approvalContext === undefined ? {} : { approvalContext }),
              ceilingMicros: op.spendCeiling
                ? await op.spendCeiling(tx, ctx.scope, args, approvalContext)
                : 0,
            },
            requestedBy: requester,
          }));
        // Only new exact proposals by the deciding owner can use the setting.
        // A retry never auto-sends an older pending proposal or executes twice.
        // In-app tools have no gateway channel and retain approval; delegated
        // work orders carry one (chat-runner) but are recorded with their
        // task, and retain approval too (docs/SUPPORT_MCP.md).
        const delegated = Boolean(data(row).requestedBy?.taskId);
        // A configured agent's proposal never uses it either (ADR 0021
        // D-16): agents have no gateway channel, and the recorded requester
        // is checked as well, so a later channel change cannot open it.
        const byAgent =
          Boolean(ctx.principal) || Boolean(data(row).requestedBy?.agentId);
        const currentActor =
          !old &&
          !delegated &&
          !byAgent &&
          ctx.channel?.kind === "mcp" &&
          op.ownerMcpAutoApproval
            ? await actorScope(
                ctx.scope.workspaceId,
                ctx.scope.projectId,
                ctx.scope.userId,
              )
            : null;
        const currentOwner = currentActor
          ? moduleScope(currentActor, op.module)
          : null;
        const standingApproval =
          currentOwner && can(currentOwner, PROJECT_OWN)
            ? await op.ownerMcpAutoApproval?.(tx, currentOwner, args)
            : null;
        if (standingApproval) {
          await decideActionRequest(
            tx,
            currentOwner!,
            row.id,
            {
              version: row.version,
              packageHash: data(row).packageHash,
              decision: "approve",
            },
            {
              channel: "mcp_setting",
              inboxId: standingApproval.inboxId,
              inboxVersion: standingApproval.inboxVersion,
            },
          );
          row = await entity(tx, ctx.scope, "action_requests", row.id);
        }
        // An agent mandate (ADR 0019) covers only new requests too; the
        // one decision function reads the stored request, never the caller.
        // A specialist's task (an assignment run) is not the owner's
        // assistant: its proposals keep their approval.
        if (!old && !standingApproval && op.mandate && !ctx.agentTask)
          row = (await approveUnderMandate(tx, ctx.scope, row)).row;
        const state = data(row);
        const status = currentActionRequestStatus(state);
        const result =
          status === "consumed" && op.executionResult
            ? await op.executionResult(tx, ctx.scope, state.executionResult)
            : undefined;
        return {
          output: {
            actionRequestId: row.id,
            deduplicated: Boolean(old),
            approveUrl: mcpApproveUrl(ctx.scope.projectId),
            status,
            requiresApproval: status === "pending",
            ...(state.decision?.decision === "approve"
              ? {
                  approvedBy:
                    state.decision.channel === "mandate"
                      ? ("mandate" as const)
                      : state.decision.channel === "mcp_setting"
                        ? ("inbox_setting" as const)
                        : ("person" as const),
                }
              : {}),
            ...(result === undefined ? {} : { result }),
          },
          cards: [
            {
              kind: "status" as const,
              label:
                status === "consumed"
                  ? op.ownerMcpAutoApproval
                    ? "Reply queued"
                    : "Action completed"
                  : status === "pending"
                    ? op.deciderRole === "editor"
                      ? "Approval required"
                      : "Owner approval required"
                    : "Request closed",
              status:
                status === "consumed"
                  ? op.ownerMcpAutoApproval
                    ? "queued"
                    : "completed"
                  : status === "pending"
                    ? "confirmation_required"
                    : status,
            },
          ],
        };
      });
    },
  });
  return { tool, actionType, action };
}
