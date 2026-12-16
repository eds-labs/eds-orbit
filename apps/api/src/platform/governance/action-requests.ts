import { delegatedRequester } from "../tasks/delegation.ts";
import { z } from "zod";
import {
  authorize,
  can,
  PROJECT_OWN,
  PROJECT_WRITE,
} from "../tenancy/permissions.ts";
import {
  authDb,
  scoped,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  audit,
  create,
  data,
  DomainError,
  entity,
  hash,
  list,
  listedRequester,
  update,
} from "../../shared.ts";
import {
  activePolicyRecord,
  activeSpendMandateRef,
} from "../ai/spend-mandate.ts";
import {
  agentExecutionRequester,
  currentCrossProjectContext,
} from "../agents/agent-execution.ts";
import {
  registeredActionType,
  registeredActionTypeOwner,
  registeredChannelDirectories,
} from "../modules/contributions.ts";
import { moduleScope } from "../tenancy/module-roles.ts";
import { apiKeyStillProposes } from "../api-keys/keys.ts";

/**
 * Generic action requests (ADR 0008), stored as Entity(kind="action_requests").
 * A request binds one exact payload by hash; a decision is single-use and is
 * consumed by the executor in the same transaction as its budget reservation.
 */
const KIND = "action_requests";
export type ActionRequestRow = Awaited<ReturnType<typeof create>>;
type Row = ActionRequestRow;

/**
 * The other projects whose data entered the personal assistant's turn that
 * made the proposal (ADR 0022 §5, cross-project taint): such a request is
 * never approved under a mandate (CROSS_PROJECT_CONTEXT).
 */
const crossProjectContext = z.array(z.uuid()).min(1).max(50).optional();

export const requestedBy = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("user"),
      userId: z.string().min(1),
      crossProjectContext,
    })
    .strict(),
  z
    .object({
      kind: z.literal("agent"),
      // The assistant's member, or a configured agent's sponsor.
      userId: z.string().min(1),
      agentRunId: z.string().nullable(),
      // A configured agent (ADR 0021): which agent, at which activated
      // version, in which work order, and who asked for that work order.
      agentId: z.uuid().optional(),
      agentVersion: z.number().int().positive().optional(),
      workOrderId: z.uuid().optional(),
      requesterUserId: z.string().min(1).optional(),
      crossProjectContext,
    })
    .strict(),
  // A proposal from an MCP client (WP-M4): the client and grant it came from,
  // and the hash of its arguments, never the arguments themselves.
  z
    .object({
      kind: z.literal("mcp"),
      userId: z.string().min(1),
      clientId: z.string().min(1),
      grantId: z.string().min(1),
      agentRunId: z.string().nullable(),
      taskId: z.uuid().optional(),
      argsHash: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict(),
  // A proposal through the versioned API (ADR 0029, CH1.13): the project API
  // key it came from. `userId` is the key's principal (`api_key:<id>`).
  z
    .object({
      kind: z.literal("api_key"),
      userId: z.string().regex(/^api_key:[0-9a-f-]{36}$/),
      keyId: z.uuid(),
      prefix: z.string().min(1).max(32),
    })
    .strict(),
]);
export type RequestedBy = z.infer<typeof requestedBy>;

export const actionDecision = z
  .object({
    version: z.number().int().positive(),
    packageHash: z.string().regex(/^[a-f0-9]{64}$/),
    decision: z.enum(["approve", "reject"]),
    reason: z.string().trim().min(1).max(500).optional(),
    // Assignment confirmation and plan activation require this exact human image-use consent.
    imageRightsConsent: z.boolean().optional(),
  })
  .strict();

/**
 * Risk classes of ADR 0008 §1. `W0_internal` is the legacy spelling of `W0`
 * that stored requests and older types still carry.
 */
export const RISK_CLASSES = [
  "R0",
  "W0",
  "W0_internal",
  "C1",
  "C2",
  "W1",
  "W2",
  "D1",
  "D2",
  "F1",
  "F2",
  "G",
] as const;
export type RiskClass = (typeof RISK_CLASSES)[number];

/**
 * The only classes an agent mandate may cover (ADR 0019 §2): internal
 * writes and internal paid work. Every other class is a hard floor.
 */
export const MANDATABLE_RISK_CLASSES: readonly RiskClass[] = [
  "W0",
  "W0_internal",
  "C1",
  "C2",
];

/** What a stored agent mandate grants, as the decision reads it (ADR 0019). */
export type AgentMandateTerms = {
  maxCostMicrosPerAction: number;
  options: Record<string, string[]>;
};

/**
 * Code-owned marker that an owner may cover a type with an agent mandate
 * (ADR 0019 §2). Only internal classes may set it; a test checks the
 * registry. `options` names the payload choices an owner can limit (for
 * example the art modes of a preview); `check` returns the codes of what a
 * payload does outside the mandate's terms, an empty list when it fits.
 */
export type ActionMandateDescriptor<P> = {
  /** The largest cost one action may name under any mandate (USD millionths). */
  maxCostMicrosPerAction: number;
  options?: Record<string, readonly string[]>;
  check?: (payload: P, terms: AgentMandateTerms) => string[];
  /**
   * For types that generate images: the image terms a separate rights
   * consent is bound to, read when the owner grants it (ADR 0019 §7).
   */
  rightsTerms?: (tx: DbTx, scope: Scope) => Promise<Record<string, unknown>>;
};

export type ActionDefinition<P> = {
  riskClass: RiskClass;
  approvalMode: "approval_required";
  /** Present only for types an agent mandate may cover (ADR 0019). */
  mandate?: ActionMandateDescriptor<P>;
  deciderRole: "owner" | "editor";
  /** This action may only be proposed and decided by an interactive member. */
  humanOnly?: true;
  /** Both outcomes require a reason and the type's current-source validation. */
  requiresDecisionReason?: true;
  /** The approved result only authorizes a separate native operation. */
  authorizationOnly?: true;
  /** Opt in only when the type's revalidation is read-only and stale inbox entries should be hidden. */
  verifyCurrentInInbox?: true;
  /**
   * `editors`: an editor-decided type the approvals list shows to the
   * members who may decide it (project management). Owner-decided types
   * are always listed for owners; other editor types are decided where
   * they were proposed (e.g. a package in chat).
   */
  inbox?: "editors";
  /**
   * An MCP client may only propose types that set this (WP-M4); hard floors
   * and unreviewed types never do. The decision stays with the decider role.
   */
  mcpProposable?: boolean;
  mcpScopes?: readonly string[];
  /**
   * A project API key may only propose types that set this (ADR 0029,
   * CH1.13); the decision stays with the decider role.
   */
  apiProposable?: boolean;
  /**
   * False for types that spend nothing and need no Marketing automation
   * (such as a configuration change): no active policy is required.
   */
  policyRequired?: boolean;
  /**
   * What must be active to propose this type (ADR 0015): the AI spend
   * mandate (the platform's spending authority or a Marketing policy), the
   * Marketing publishing policy, or nothing (`[]`, for reviewed types that
   * spend nothing). Without it a Marketing type needs the publishing policy
   * and any other type the spend mandate; `policyRequired: false` means `[]`.
   */
  requires?: readonly ActionRequirement[];
  ttlMs: number;
  payload: z.ZodType<P>;
  costCeilingMicros: (payload: P) => number;
  /** Module-owned exact proposal summary for native approval renderers. */
  summary?: (payload: P) => Record<string, unknown>;
  /** Live operation fields for authorized native approvers, never MCP receipts. */
  nativeOperationFields?: (
    tx: DbTx,
    scope: Scope,
    payload: P,
  ) => Promise<Record<string, unknown>>;
  /**
   * Who of the members with the decider role may decide this request, for
   * types only one person may confirm (an assistant delegation is confirmed
   * by its requester, ADR 0021 D-06). Absent: every such member.
   */
  mayDecide?: (member: Scope, payload: P) => boolean;
  /** Rechecked at decision time; throws when the request no longer matches. */
  revalidate: (tx: DbTx, scope: Scope, payload: P) => Promise<void>;
  onApproved: (tx: DbTx, scope: Scope, request: Row) => Promise<void>;
  /** Module-owned projection of a durable result, e.g. current delivery state. */
  executionResult?: (tx: DbTx, scope: Scope, request: Row) => Promise<unknown>;
};

export type ActionRequirement = "spend_mandate" | "publishing_policy";

/** What a type needs to be proposed, with today's defaults (ADR 0015). */
export function actionRequirements(
  actionType: string,
  type: Pick<ActionDefinition<unknown>, "policyRequired" | "requires">,
): readonly ActionRequirement[] {
  if (type.policyRequired === false) return [];
  if (type.requires) return type.requires;
  return registeredActionTypeOwner(actionType) === "marketing"
    ? ["publishing_policy"]
    : ["spend_mandate"];
}

/**
 * Action types are code constants contributed by modules (WP1.6): no policy,
 * prompt, imported document or model output can change them.
 */
export type ActionType = string;

function definition(actionType: unknown): ActionDefinition<any> {
  const found =
    typeof actionType === "string"
      ? registeredActionType(actionType)
      : undefined;
  if (!found) throw new DomainError("ACTION_TYPE_NOT_SUPPORTED", 409);
  return found;
}

/**
 * The requester with the turn's cross-project taint (ADR 0022 §5): while a
 * personal assistant's tool runs in this project after data of other
 * projects entered its turn, the request names those projects. A tool
 * cannot leave them out; MCP requesters never run inside such a turn.
 */
function withCrossProjectContext(scope: Scope, by: RequestedBy): RequestedBy {
  const others = currentCrossProjectContext()?.filter(
    (projectId) => projectId !== scope.projectId,
  );
  if (!others?.length || by.kind === "mcp" || by.kind === "api_key") return by;
  const merged = [...new Set([...(by.crossProjectContext ?? []), ...others])];
  return { ...by, crossProjectContext: merged.slice(0, 50) };
}

export async function createActionRequest(
  tx: DbTx,
  scope: Scope,
  input: { actionType: ActionType; payload: unknown; requestedBy: RequestedBy },
) {
  const type = definition(input.actionType);
  const requester = requestedBy.parse(
    withCrossProjectContext(
      scope,
      delegatedRequester(input.payload) ??
        agentExecutionRequester() ??
        input.requestedBy,
    ),
  );
  if (
    type.humanOnly &&
    (requester.kind !== "user" ||
      requester.userId !== scope.userId ||
      requester.crossProjectContext?.length)
  )
    throw new DomainError("ACTION_TYPE_NOT_PROPOSABLE", 403);
  if (requester.kind === "mcp" && type.mcpProposable !== true)
    throw new DomainError("ACTION_TYPE_NOT_PROPOSABLE", 403);
  if (requester.kind === "api_key" && type.apiProposable !== true)
    throw new DomainError("ACTION_TYPE_NOT_PROPOSABLE", 403);
  const payload = type.payload.parse(input.payload);
  // Types that spend nothing and need no automation may run without one;
  // the error code stays the same for every missing requirement.
  const requires = actionRequirements(input.actionType, type);
  const policy = requires.length ? await activePolicyRecord(tx, scope) : null;
  if (requires.includes("publishing_policy") && !policy)
    throw new DomainError("ACTIVE_POLICY_REQUIRED", 409);
  const spendPolicy = requires.includes("spend_mandate")
    ? await activeSpendMandateRef(tx, scope)
    : null;
  if (requires.includes("spend_mandate") && !spendPolicy)
    throw new DomainError("ACTIVE_POLICY_REQUIRED", 409);
  const packageHash = hash({ actionType: input.actionType, payload });
  const row = await create(tx, scope, KIND, {
    actionType: input.actionType,
    riskClass: type.riskClass,
    approvalMode: type.approvalMode,
    policy: policy ? { id: policy.id, version: policy.version } : null,
    // The mandate the request was proposed under (ADR 0015).
    ...(spendPolicy
      ? { spendPolicy: { id: spendPolicy.id, version: spendPolicy.version } }
      : {}),
    requestedBy: requester,
    payload,
    packageHash,
    costCeilingMicros: type.costCeilingMicros(payload),
    status: "pending",
    expiresAt: new Date(Date.now() + type.ttlMs).toISOString(),
  });
  // Never the payload: who proposed which exact package is enough to trace it.
  if (requester.kind === "mcp")
    await audit(tx, scope, "action_request.proposed", row.id, {
      actionType: input.actionType,
      packageHash,
      clientId: requester.clientId,
      grantId: requester.grantId,
    });
  if (requester.kind === "api_key")
    await audit(tx, scope, "action_request.proposed", row.id, {
      actionType: input.actionType,
      packageHash,
      apiKeyPrefix: requester.prefix,
    });
  return row;
}

/** Who proposed through MCP: one user through one client (the workspace is the scope's). */
export type McpProposer = { userId: string; clientId: string };

/**
 * The newest pending, unexpired MCP proposal of this user and client for the
 * same type and arguments, so a retried call returns it instead of proposing
 * twice (D-M4-4). Matches on user and client, not on the grant id (the
 * identity rule of the cancellation), so a retry after a re-selection still
 * finds the proposal of the replaced grant; the caller checks that grant
 * still stands. Bounded: only the newest matches are inspected.
 */
export async function findPendingMcpProposal(
  tx: DbTx,
  scope: Scope,
  input: McpProposer & { actionType: string; argsHash: string; now: Date },
): Promise<Row | null> {
  const rows = await tx.entity.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      kind: KIND,
      AND: [
        { data: { path: ["status"], equals: "pending" } },
        { data: { path: ["actionType"], equals: input.actionType } },
        { data: { path: ["requestedBy", "kind"], equals: "mcp" } },
        { data: { path: ["requestedBy", "userId"], equals: input.userId } },
        { data: { path: ["requestedBy", "clientId"], equals: input.clientId } },
        { data: { path: ["requestedBy", "argsHash"], equals: input.argsHash } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  return (
    rows.find((row) => Date.parse(data(row).expiresAt) > input.now.getTime()) ??
    null
  );
}

export const MCP_ACTION_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "consumed",
  "canceled",
  "expired",
] as const;
export type McpActionStatus = (typeof MCP_ACTION_STATUSES)[number];

/**
 * What an MCP client may learn about its own proposal (WP-M4, D-M4-12):
 * type, status, times. Never the payload, hash, policy or any user id.
 * NOT_FOUND, with one body, unless the request is in this project and was
 * proposed by the same user through the same client (in this workspace; the
 * identity rule of the cancellation and the dedupe, so a re-selection that
 * replaced the grant keeps the client's own proposals visible), so a client
 * cannot probe other requests.
 * `expired` is derived: only a request that is still pending can expire; an
 * approved one has already run (the approval executes it) and stays approved.
 */
export async function mcpActionRequestStatus(
  tx: DbTx,
  scope: Scope,
  id: string,
  proposer: McpProposer,
  now: Date = new Date(),
) {
  return actionRequestStatus(
    tx,
    scope,
    id,
    (row) => {
      const by = data(row).requestedBy;
      return (
        by?.kind === "mcp" &&
        by.userId === proposer.userId &&
        by.clientId === proposer.clientId
      );
    },
    now,
  );
}

/** A pending request stops awaiting approval once its stored deadline passes. */
export function currentActionRequestStatus(
  request: { status?: unknown; expiresAt?: unknown },
  now = new Date(),
): McpActionStatus {
  const status = String(request.status) as McpActionStatus;
  return status === "pending" && Date.parse(String(request.expiresAt)) <= now.getTime()
    ? "expired"
    : status;
}

/**
 * The state of one request as `mcpActionRequestStatus` reports it, for a
 * reader `mayRead` admits: type, status, times, never the payload, hash,
 * policy or any user id. NOT_FOUND, with one body, for any other request,
 * so a reader cannot probe requests it may not see.
 */
export async function actionRequestStatus(
  tx: DbTx,
  scope: Scope,
  id: string,
  mayRead: (row: Row) => boolean,
  now: Date = new Date(),
) {
  const row = await entity(tx, scope, KIND, id);
  const d = data(row);
  if (!mayRead(row)) throw new DomainError("NOT_FOUND", 404);
  return {
    actionRequestId: row.id,
    actionType: String(d.actionType),
    status: currentActionRequestStatus(d, now),
    createdAt: row.createdAt.toISOString(),
    expiresAt: String(d.expiresAt),
    decidedAt:
      typeof d.decision?.decidedAt === "string"
        ? (d.decision.decidedAt as string)
        : null,
  };
}

/** Grants that ended by being replaced or superseded keep their authorization (see mcp-auth/grants.ts). */
const GRANT_CONTINUES = ["replaced", "superseded"];

/**
 * Whether the authorization an MCP proposal came from still allows proposing
 * in this project, for a proposal made at `since`: its grant (named by
 * `by.grantId`, of `by`'s user and client in this workspace) is active, or
 * was replaced by the active grant of the same user, client and workspace;
 * that grant has `orbit:propose` and covers the project, and its user is
 * still a member of the workspace (and of the project, unless an owner).
 * A successor never revives an old proposal: no grant of (user, client,
 * workspace) may have ended for another reason than a replacement since
 * `since` (a revocation, a denial, a client change) and proposals may not
 * have been stopped since. Used when a proposal is created (inside its
 * project transaction), for a dedupe hit, and before an approval. Bounded:
 * a fixed handful of single-row queries on the auth database.
 */
export async function mcpGrantStillProposes(
  by: McpProposer & { grantId: string },
  at: { workspaceId: string; projectId: string },
  since: Date,
  required: { module?: string; modules?: readonly string[]; scopes?: readonly string[] } = {},
): Promise<boolean> {
  const select = {
    status: true,
    revokedBy: true,
    scopes: true,
    userId: true,
    clientId: true,
    workspaceId: true,
    projectIds: true,
    allCurrentProjects: true,
    modules: true,
    expiresAt: true,
  } as const;
  const origin = await authDb.mcpGrant.findUnique({
    where: { id: by.grantId },
    select,
  });
  if (
    !origin ||
    origin.workspaceId !== at.workspaceId ||
    origin.userId !== by.userId ||
    origin.clientId !== by.clientId
  )
    return false;
  const identity = {
    userId: origin.userId,
    clientId: origin.clientId,
    workspaceId: at.workspaceId,
  };
  let grant: typeof origin | null = origin;
  if (origin.status !== "active") {
    if (
      origin.status !== "revoked" ||
      !GRANT_CONTINUES.includes(origin.revokedBy ?? "")
    )
      return false;
    grant = await authDb.mcpGrant.findFirst({
      where: { ...identity, status: "active" },
      select,
    });
  }
  if (
    grant?.status !== "active" ||
    !grant.scopes.includes("orbit:propose") ||
    (grant.expiresAt !== null && grant.expiresAt.getTime() <= Date.now()) ||
    (required.scopes ?? []).some((s) => !grant.scopes.includes(s)) ||
    (grant.modules.length > 0 &&
      [required.module, ...(required.modules ?? [])].some(
        (module) => module && module !== "platform" && !grant.modules.includes(module),
      )) ||
    !(grant.allCurrentProjects || grant.projectIds.includes(at.projectId))
  )
    return false;
  const [member, projectMember, ended, stopped] = await Promise.all([
    authDb.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: at.workspaceId,
          userId: identity.userId,
        },
      },
      select: { role: true },
    }),
    authDb.projectMember.findFirst({
      where: {
        workspaceId: at.workspaceId,
        projectId: at.projectId,
        userId: identity.userId,
      },
      select: { userId: true },
    }),
    authDb.mcpGrant.findFirst({
      where: {
        ...identity,
        status: "revoked",
        activatedAt: { not: null },
        revokedAt: { gte: since },
        revokedBy: { notIn: GRANT_CONTINUES },
      },
      select: { id: true },
    }),
    authDb.mcpGrantEvent.findFirst({
      where: {
        ...identity,
        action: "grant.proposals_disabled",
        createdAt: { gte: since },
      },
      select: { id: true },
    }),
  ]);
  if (!member || (member.role !== "owner" && !projectMember)) return false;
  return !ended && !stopped;
}

/**
 * Where a decision came from: a member in the web UI, the Support inbox rule
 * for the owner's own MCP replies, or an agent mandate (ADR 0019; only
 * `approveUnderMandate` in authorization.ts builds this one, after
 * `resolveAuthorization` accepted the request).
 */
export type DecisionSource =
  | { channel: "web" }
  | { channel: "mcp_setting"; inboxId: string; inboxVersion: number }
  | { channel: "mandate"; mandateId: string; mandateVersion: number };

/** The decision fields a source adds to the request and its audit event. */
function sourceFields(source: DecisionSource) {
  if (source.channel === "mcp_setting")
    return { inboxId: source.inboxId, inboxVersion: source.inboxVersion };
  if (source.channel === "mandate")
    return {
      mandateId: source.mandateId,
      mandateVersion: source.mandateVersion,
    };
  return {};
}

/** Records an authenticated user's decision on the exact version and hash that were shown. */
export async function decideActionRequest(
  tx: DbTx,
  member: Scope,
  id: string,
  raw: unknown,
  source: DecisionSource = { channel: "web" },
) {
  const input = actionDecision.parse(raw);
  if (member.userId === "worker")
    throw new DomainError("DECISION_USER_REQUIRED", 403);
  const row = await entity(tx, member, KIND, id);
  const d = data(row);
  const type = definition(d.actionType);
  // The member decides, and the type's module runs, with the member's role
  // in the type's module (WP4.5): "none" is MODULE_NOT_AVAILABLE.
  const scope = moduleScope(member, registeredActionTypeOwner(d.actionType));
  if (type.deciderRole === "owner")
    authorize(scope, PROJECT_OWN, "OWNER_REQUIRED");
  else authorize(scope, PROJECT_WRITE, "EDITOR_REQUIRED");
  if (type.mayDecide && !type.mayDecide(scope, type.payload.parse(d.payload)))
    throw new DomainError("DECIDER_NOT_ALLOWED", 403);
  if (
    type.humanOnly &&
    (source.channel !== "web" || d.requestedBy?.kind !== "user")
  )
    throw new DomainError("DECISION_USER_REQUIRED", 403);
  if (type.requiresDecisionReason && !input.reason)
    throw new DomainError("ACTION_DECISION_REASON_REQUIRED", 422);
  if (d.status !== "pending") {
    // A repeated click with the same decision returns the recorded result.
    if (
      d.decision?.userId === scope.userId &&
      d.decision?.decision === input.decision &&
      d.packageHash === input.packageHash &&
      (!type.requiresDecisionReason || d.decision.reason === input.reason)
    )
      return row;
    throw new DomainError("ACTION_REQUEST_NOT_PENDING", 409);
  }
  if (row.version !== input.version || d.packageHash !== input.packageHash)
    throw new DomainError("ACTION_REQUEST_STALE", 409);
  if (Date.parse(d.expiresAt) <= Date.now())
    throw new DomainError("ACTION_REQUEST_EXPIRED", 409);
  const approve = input.decision === "approve";
  // An approval executes: it needs the proposing grant to still stand. This
  // holds even when the cancellation at revocation did not run (D-M4-10).
  if (
    approve &&
    d.requestedBy?.kind === "mcp" &&
    !(await mcpGrantStillProposes(d.requestedBy, scope, row.createdAt, {
      module: registeredActionTypeOwner(d.actionType),
      scopes: type.mcpScopes,
    }))
  )
    throw new DomainError("MCP_GRANT_ENDED", 409);
  if (approve && d.requestedBy?.kind === "mcp" && type.mcpProposable !== true)
    throw new DomainError("ACTION_TYPE_NOT_PROPOSABLE", 403);
  // A key's proposal executes only while the key still stands (revoked or
  // expired keys end their open proposals at decision time).
  if (approve && d.requestedBy?.kind === "api_key") {
    if (type.apiProposable !== true) throw new DomainError("ACTION_TYPE_NOT_PROPOSABLE", 403);
    if (!(await apiKeyStillProposes(String(d.requestedBy.keyId), scope))) throw new DomainError("API_KEY_ENDED", 409);
  }
  // A standing decision only approves; a refusal is always a person's.
  if (source.channel !== "web" && !approve)
    throw new DomainError("DECISION_USER_REQUIRED", 403);
  if (approve || type.requiresDecisionReason)
    await type.revalidate(tx, scope, type.payload.parse(d.payload));
  const decided = await update(tx, scope, row, {
    ...d,
    status: approve ? "approved" : "rejected",
    decision: {
      userId: scope.userId,
      decision: input.decision,
      decidedAt: new Date().toISOString(),
      channel: source.channel,
      ...sourceFields(source),
      ...(input.reason && { reason: input.reason }),
      ...(input.imageRightsConsent === undefined
        ? {}
        : { imageRightsConsent: input.imageRightsConsent }),
    },
    // The resolved mode of ADR 0008 §5 for a request a mandate approved.
    ...(source.channel === "mandate"
      ? {
          authorization: {
            mode: "auto_within_policy",
            mandateId: source.mandateId,
            mandateVersion: source.mandateVersion,
          },
        }
      : {}),
  });
  await audit(
    tx,
    scope,
    approve ? "action_request.approved" : "action_request.rejected",
    row.id,
    {
      actionType: d.actionType,
      packageHash: d.packageHash,
      ...(source.channel === "web"
        ? {}
        : { decisionSource: source.channel, ...sourceFields(source) }),
    },
  );
  if (approve) await type.onApproved(tx, scope, decided);
  return decided;
}

/** An approved request an execution may run; also the same execution re-entering after a crash. */
export async function executableActionRequest(
  tx: DbTx,
  scope: Scope,
  id: string,
  executionId: string,
) {
  const row = await entity(tx, scope, KIND, id);
  const d = data(row);
  if (d.status === "consumed") {
    if (d.consumedBy?.executionId === executionId) return row;
    throw new DomainError("ACTION_REQUEST_CONSUMED", 409);
  }
  if (d.status !== "approved")
    throw new DomainError("ACTION_REQUEST_NOT_APPROVED", 409);
  if (Date.parse(d.expiresAt) <= Date.now())
    throw new DomainError("ACTION_REQUEST_EXPIRED", 409);
  return row;
}

/** Uses the approval once; call it in the executor's reservation transaction. */
export async function consumeActionRequest(
  tx: DbTx,
  scope: Scope,
  id: string,
  executionId: string,
  packageHash: string,
) {
  const row = await executableActionRequest(tx, scope, id, executionId);
  const d = data(row);
  if (d.packageHash !== packageHash)
    throw new DomainError("ACTION_REQUEST_STALE", 409);
  if (d.status === "consumed") return row;
  return update(tx, scope, row, {
    ...d,
    status: "consumed",
    consumedBy: { executionId, consumedAt: new Date().toISOString() },
  });
}

/**
 * Withdraws a request before it is used; a consumed request is returned
 * unchanged. The scope's user is the actor (a member, or the platform's
 * "system"); no role is read. A `reason` (a short code) is recorded on the
 * request and its audit event, and so is `initiatedBy`, the user whose
 * action made the platform withdraw it. `pendingOnly` leaves an approved
 * request unchanged too.
 */
export async function cancelActionRequest(
  tx: DbTx,
  scope: Pick<Scope, "workspaceId" | "projectId" | "userId">,
  id: string,
  reason?: string,
  options: { pendingOnly?: boolean; initiatedBy?: string | null } = {},
) {
  const row = await entity(tx, scope, KIND, id);
  const d = data(row);
  const cancelable = options.pendingOnly
    ? ["pending"]
    : ["pending", "approved"];
  if (!cancelable.includes(d.status)) return row;
  const canceled = await update(tx, scope, row, {
    ...d,
    status: "canceled",
    canceledBy: scope.userId,
    canceledAt: new Date().toISOString(),
    ...(reason ? { canceledReason: reason } : {}),
    ...(options.initiatedBy
      ? { canceledInitiatedBy: options.initiatedBy }
      : {}),
  });
  await audit(tx, scope, "action_request.canceled", row.id, {
    actionType: d.actionType,
    ...(reason ? { reason } : {}),
    ...(options.initiatedBy ? { initiatedBy: options.initiatedBy } : {}),
  });
  return canceled;
}

/** Pending requests listed per round; the sweep ends when a round finds fewer. */
const CANCEL_BATCH = 100;
const CANCEL_ROUNDS = 20;

/** The actor id of everything the platform does on its own (also mcp-auth/grants.ts). */
export const SYSTEM_ACTOR_ID = "system";

/** Why the platform withdrew MCP proposals (D-M4-10, D-M5-8). */
export type McpCancellationReason =
  "mcp_grant_ended" | "mcp_proposals_stopped" | "mcp_client_changed";

/**
 * Who withdraws MCP proposals (D-M5-8): the platform, never a member, so no
 * role is assumed. `initiatedBy` names the user whose grant change caused
 * it (the grant's user or an owner), null when the platform did it alone
 * (a client change).
 */
export type McpCancellationActor = {
  kind: "system";
  reason: McpCancellationReason;
  initiatedBy: string | null;
};

/**
 * Cancels the PENDING proposals an MCP client made for one user in this
 * project (WP-M4, D-M4-10): used when the user's grant for the client is
 * revoked, stops proposing or its client changed. Matches on user and
 * client, not on the grant id, so proposals of an earlier grant that was
 * replaced go too. Approved requests are not touched: their approval
 * already ran.
 *
 * Each request is canceled in its own project transaction (`scoped()`,
 * which holds the project lock a decision holds too, so an approval cannot
 * land in the middle of one, and `pendingOnly` keeps an approval that came
 * first): a failure of one is handed to `onFailure` and the sweep goes on
 * with the others (D-M5-8). A request left pending that way stays
 * unapprovable, because an approval re-checks the grant
 * (`mcpGrantStillProposes`). The listing itself failing throws. Returns the
 * numbers canceled and failed.
 */
export async function cancelMcpProposals(
  project: { workspaceId: string; projectId: string },
  proposer: { userId: string; clientId: string },
  actor: McpCancellationActor,
  onFailure: (actionRequestId: string, error: unknown) => void,
): Promise<{ canceled: number; failed: number }> {
  const scope = { ...project, userId: SYSTEM_ACTOR_ID };
  const failed: string[] = [];
  let canceled = 0;
  for (let round = 0; round < CANCEL_ROUNDS; round += 1) {
    const rows = await scoped(project.workspaceId, project.projectId, (tx) =>
      tx.entity.findMany({
        where: {
          workspaceId: project.workspaceId,
          projectId: project.projectId,
          kind: KIND,
          // A request that failed once is not tried again in this sweep.
          ...(failed.length ? { id: { notIn: failed } } : {}),
          AND: [
            { data: { path: ["status"], equals: "pending" } },
            { data: { path: ["requestedBy", "kind"], equals: "mcp" } },
            {
              data: {
                path: ["requestedBy", "userId"],
                equals: proposer.userId,
              },
            },
            {
              data: {
                path: ["requestedBy", "clientId"],
                equals: proposer.clientId,
              },
            },
          ],
        },
        orderBy: { createdAt: "asc" },
        select: { id: true },
        take: CANCEL_BATCH,
      }),
    );
    for (const { id } of rows) {
      try {
        await scoped(project.workspaceId, project.projectId, (tx) =>
          cancelActionRequest(tx, scope, id, actor.reason, {
            pendingOnly: true,
            initiatedBy: actor.initiatedBy,
          }),
        );
        canceled += 1;
      } catch (error) {
        failed.push(id);
        onFailure(id, error);
      }
    }
    if (rows.length < CANCEL_BATCH) break;
  }
  return { canceled, failed: failed.length };
}

/** What an approval does, as the inbox explains it (from the risk class, ADR 0008 §1). */
export type ActionEffect =
  | "internal"
  | "paid"
  | "external"
  | "public"
  | "deletion"
  | "governance";

export function actionEffect(riskClass: string): ActionEffect {
  if (riskClass === "C1" || riskClass === "C2") return "paid";
  if (riskClass === "W1") return "external";
  if (riskClass === "W2") return "public";
  if (riskClass === "D1" || riskClass === "D2") return "deletion";
  if (["F1", "F2", "G"].includes(riskClass)) return "governance";
  return "internal";
}

/**
 * How the inbox presents a request (Approval UX v2): the owning module, the
 * effect of approving it, whether it stays inside Orbit, and whether an owner
 * could cover the type with an agent mandate instead of deciding each one.
 */
export function actionPresentation(actionType: string, riskClass: string) {
  const type = registeredActionType(actionType);
  const effect = actionEffect(String(type?.riskClass ?? riskClass));
  return {
    module: registeredActionTypeOwner(actionType) ?? "platform",
    effect,
    internal: effect === "internal" || effect === "paid",
    mandatable: Boolean(
      type?.mandate && MANDATABLE_RISK_CLASSES.includes(type.riskClass),
    ),
  };
}

/** The trimmed requester of the inbox list (platform/shared.ts). */
export { listedRequester };

/**
 * Owners' open decisions as rows: pending, unexpired requests whose action
 * type needs an owner, newest first, among the 50 newest pending ones. The
 * owner's list and the attention item count the same rows.
 */
export async function openOwnerRequests(
  tx: DbTx,
  scope: Scope,
  now = new Date(),
) {
  const rows = await tx.entity.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      kind: KIND,
      data: { path: ["status"], equals: "pending" },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const ownerRequests = rows.filter((row) => {
    const d = data(row);
    const type = registeredActionType(String(d.actionType));
    // As the list always read it: only a known past expiry drops a request.
    return (
      type?.deciderRole === "owner" &&
      !(Date.parse(d.expiresAt) <= now.getTime())
    );
  });
  return currentInboxRequests(tx, scope, ownerRequests);
}

/**
 * The open requests a member may decide: owner-decided types for owners,
 * editor-decided types listed for editors (`inbox: "editors"`, project
 * management, ADR 0016/0017) for members who write in the type's module,
 * both with their role in that module (WP4.5).
 */
export async function openDecidableRequests(
  tx: DbTx,
  member: Scope,
  now = new Date(),
  requestId?: string,
) {
  const rows = await tx.entity.findMany({
    where: {
      workspaceId: member.workspaceId,
      projectId: member.projectId,
      kind: KIND,
      ...(requestId && { id: requestId }),
      data: { path: ["status"], equals: "pending" },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return currentInboxRequests(
    tx,
    member,
    rows.filter((row) => decidableBy(member, row, now)),
  );
}

async function currentInboxRequests(tx: DbTx, member: Scope, rows: Row[]) {
  const visible: Row[] = [];
  for (const row of rows) {
    const d = data(row);
    const type = registeredActionType(String(d.actionType));
    if (type?.verifyCurrentInInbox) {
      const payload = type.payload.safeParse(d.payload);
      if (!payload.success) continue;
      try {
        const scope = moduleScope(
          member, registeredActionTypeOwner(String(d.actionType)),
        );
        await type.revalidate(tx, scope, payload.data);
      } catch (error) {
        if (
          error instanceof DomainError &&
          [400, 403, 404, 409, 422].includes(error.status)
        ) continue;
        throw error;
      }
    }
    visible.push(row);
  }
  return visible;
}

/**
 * Whether the member may decide this pending, unexpired request in their
 * inbox: the rule of `openDecidableRequests` for one row.
 */
export function decidableBy(member: Scope, row: Row, now = new Date()) {
  const d = data(row);
  if (d.status !== "pending") return false;
  const type = registeredActionType(String(d.actionType));
  if (!type || Date.parse(d.expiresAt) <= now.getTime()) return false;
  if (type.deciderRole === "editor" && type.inbox !== "editors") return false;
  let scope: Scope;
  try {
    scope = moduleScope(member, registeredActionTypeOwner(String(d.actionType)));
  } catch {
    return false;
  }
  if (type.mayDecide) {
    const payload = type.payload.safeParse(d.payload);
    if (!payload.success || !type.mayDecide(scope, payload.data)) return false;
  }
  return can(scope, type.deciderRole === "owner" ? PROJECT_OWN : PROJECT_WRITE);
}

/**
 * The open decisions of a member (`openDecidableRequests`) with what they
 * must see to decide.
 */
export async function listActionRequests(
  tx: DbTx,
  scope: Scope,
  requestId?: string,
) {
  const rows = await openDecidableRequests(tx, scope, new Date(), requestId);
  if (!rows.length) return [];
  // A decision names the channel as the owner knows it, not by its ID.
  const channels = new Map<string, Record<string, unknown>>(
    (
      await Promise.all(
        registeredChannelDirectories().map((directory) => directory(tx, scope)),
      )
    )
      .flat()
      .map((channel: any) => [channel.id, channel]),
  );
  const items = [];
  for (const row of rows) {
    const d = data(row);
    const packageId =
      typeof d.payload?.packageId === "string"
        ? d.payload.packageId
        : String(d.payload?.budgetRunKey ?? "").startsWith("package:")
          ? String(d.payload.budgetRunKey).slice("package:".length)
          : null;
    const pkg = packageId
      ? await tx.entity.findFirst({
          where: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            kind: "content_packages",
            id: packageId,
          },
        })
      : null;
    const actionType = String(d.actionType);
    const isMcpOperation = actionType.includes(".mcp.");
    const definition = registeredActionType(actionType);
    const summary = definition?.summary?.(d.payload);
    const nativeOperationFields = isMcpOperation && definition?.nativeOperationFields
      ? await definition.nativeOperationFields(
          tx,
          moduleScope(scope, registeredActionTypeOwner(actionType)),
          d.payload,
        )
      : undefined;
    items.push({
      id: row.id,
      version: row.version,
      actionType: d.actionType,
      riskClass: d.riskClass,
      packageHash: d.packageHash,
      costCeilingMicros: d.costCeilingMicros,
      expiresAt: d.expiresAt,
      createdAt: row.createdAt,
      requestedBy: listedRequester(d.requestedBy),
      presentation: actionPresentation(String(d.actionType), String(d.riskClass)),
      ...(definition?.requiresDecisionReason && { requiresReason: true }),
      ...(definition?.authorizationOnly && { authorizationOnly: true }),
      summary: {
        ...summary,
        ...(d.actionType === "platform.task.start"
          ? {
              // Either task store (platform/tasks/tasks.ts reads both).
              task: await import("../tasks/tasks.ts")
                .then(({ findTaskRecord }) =>
                  findTaskRecord(tx, scope, String(d.payload.taskId)),
                )
                .then((t) =>
                  t
                    ? {
                        description: t.description,
                        mode: t.delegation.mode,
                        modules: t.delegation.modules,
                      }
                    : null,
                ),
            }
          : {}),
        ...(isMcpOperation
          ? {
              operation: {
                ...d.payload.args,
                ...(d.payload.approvalContext === undefined
                  ? {}
                  : { approvalContext: d.payload.approvalContext }),
                // The module's own summary wins (e.g. a redacted brief).
                ...(summary?.operation as Record<string, unknown> | undefined),
                ...nativeOperationFields,
              },
            }
          : {}),
        prompt: d.payload?.prompt,
        model: d.payload?.model,
        maxCostMicros: d.payload?.maxCostMicros,
        size: d.payload?.size,
        quality: d.payload?.quality,
        channel: d.payload?.channel,
        channelName: channels.get(d.payload?.channel)?.name ?? null,
        channelPlatform: channels.get(d.payload?.channel)?.identifier ?? null,
        scheduledAt: d.payload?.scheduledAt,
        body: d.payload?.body,
        executionMode: d.payload?.executionMode,
        assetId: d.payload?.assetId,
        packageGoal: pkg ? data(pkg).goal : null,
        // The exact assignment the owner confirms, with its channels by name.
        ...(d.actionType === "assignment.confirm"
          ? {
              assignment: {
                id: d.payload.assignmentId,
                name: d.payload.name,
                kind: d.payload.kind,
                schedule: d.payload.schedule,
                contentType: d.payload.contentType,
                channels: d.payload.channels,
                channelNames: Object.fromEntries(
                  ((d.payload.channels ?? []) as string[])
                    .filter((id) => channels.has(id))
                    .map((id) => [id, channels.get(id)!.name]),
                ),
                topicFrame: d.payload.topicFrame,
                ...(d.payload.tone ? { tone: d.payload.tone } : {}),
                image: d.payload.image,
                styleAssetIds: d.payload.styleAssetIds,
                vetoMinutes: d.payload.vetoMinutes,
                approvalMode: d.payload.approvalMode ?? "delegated_review",
                monthlyBudgetMicros: d.payload.monthlyBudgetMicros,
                // Absent in the payload means "publish" (R73).
                delivery:
                  d.payload.delivery === "postiz_draft"
                    ? "postiz_draft"
                    : "publish",
              },
            }
          : {}),
      },
    });
  }
  return items;
}
