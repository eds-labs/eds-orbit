import { can } from "../tenancy/permissions.ts";
import { moduleScope } from "../tenancy/module-roles.ts";
/** Execution authority for a delegated turn; never inferred from prompt text. */
import { AsyncLocalStorage } from "node:async_hooks";
import { authDb, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { OrbitTool } from "../../modules/agents/tools/registry.ts";
import { registeredToolOwner } from "../modules/contributions.ts";
import { DomainError, hash } from "../shared.ts";
import type { McpPrincipal } from "../mcp/principal.ts";
import { SALES_READ_SCOPE, SEO_READ_SCOPE } from "../mcp/scopes.ts";

import { loadConfig } from "../../../../../packages/config/src/index.ts";

export type Delegation = {
  taskId: string;
  grantId: string;
  clientId: string;
  userId: string;
  scopes: string[];
  modules: string[];
  mode: "read" | "draft" | "execute";
  ceilingMicros: number;
};
export const delegatedExecution = new AsyncLocalStorage<Delegation>();

export async function taskDelegation(
  tx: DbTx,
  scope: Scope,
  runId: string,
): Promise<Delegation | null> {
  // Either task store: the work order table or a legacy `orbit_tasks`
  // entity (tasks.ts, the compatibility reader; imported lazily, it imports this file).
  const { taskRecordByRun } = await import("./tasks.ts");
  const record = await taskRecordByRun(tx, scope, runId);
  return record ? ({ ...record.delegation, taskId: record.id } as Delegation) : null;
}

export async function delegationPrincipal(
  scope: Scope,
  d: Delegation,
): Promise<McpPrincipal> {
  const { projectScope } = await import("../mcp/principal.ts");
  if (
    loadConfig().ORBIT_MCP_TASKS !== "true" ||
    loadConfig().ORBIT_MCP_PROPOSALS !== "true"
  )
    throw new DomainError("MCP_PROPOSALS_DISABLED", 403);
  const g = await authDb.mcpGrant.findFirst({
    where: {
      id: d.grantId,
      workspaceId: scope.workspaceId,
      userId: d.userId,
      clientId: d.clientId,
      status: "active",
    },
  });
  if (
    !g ||
    (g.expiresAt && g.expiresAt.getTime() <= Date.now()) ||
    (!g.allCurrentProjects && !g.projectIds.includes(scope.projectId))
  )
    throw new DomainError("MCP_GRANT_ENDED", 403);
  const principal: McpPrincipal = {
    userId: d.userId,
    clientId: d.clientId,
    grantId: g.id,
    workspaceId: g.workspaceId,
    scopes: new Set(d.scopes.filter((s) => g.scopes.includes(s))),
    modules: g.modules,
    projectIds: [scope.projectId],
  };
  await projectScope(principal, scope.projectId);
  if (!principal.scopes.has("orbit:propose"))
    throw new DomainError("MCP_GRANT_ENDED", 403);
  return principal;
}

/** A work order needs the same read consent as a direct organic search tool call. */
export function requireSeoTaskConsent(
  modules: readonly string[],
  scopes: ReadonlySet<string>,
) {
  if (
    modules.includes("seo") &&
    (!scopes.has("orbit:read") || !scopes.has(SEO_READ_SCOPE))
  )
    throw new DomainError("MCP_SEO_CONSENT_REQUIRED", 403);
}

/** A delegated Sales read requires the same consent as a direct MCP read. */
export function requireSalesTaskConsent(
  modules: readonly string[],
  scopes: ReadonlySet<string>,
) {
  if (
    modules.includes("sales") &&
    (!scopes.has("orbit:read") || !scopes.has(SALES_READ_SCOPE))
  )
    throw new DomainError("MCP_SALES_CONSENT_REQUIRED", 403);
}

export async function assertDelegation(
  scope: Scope,
  d: Delegation | null,
  tx?: DbTx,
) {
  if (!d) return;
  const { projectScope } = await import("../mcp/principal.ts");
  const { principalModules } = await import("../mcp/visibility.ts");
  const p = await delegationPrincipal(scope, d);
  requireSeoTaskConsent(d.modules, p.scopes);
  requireSalesTaskConsent(d.modules, p.scopes);
  const allowed = await principalModules(
    p,
    await projectScope(p, scope.projectId),
    tx,
  );
  if (d.modules.some((m) => !allowed.includes(m)))
    throw new DomainError("MCP_MODULE_ACCESS_CHANGED", 403);
}

export async function authorizeDelegatedTool(
  scope: Scope,
  d: Delegation | null,
  tool: OrbitTool,
) {
  if (!d) return scope;
  await assertDelegation(scope, d);
  const { projectScope } = await import("../mcp/principal.ts");
  const { principalModules } = await import("../mcp/visibility.ts");
  const p = await delegationPrincipal(scope, d);
  if (tool.name === "propose_campaign")
    throw new DomainError("MCP_TOOL_NOT_ALLOWED", 403);
  // A delegated order may read the AI project manager's state, but never
  // spend its budget or dispatch coding work (ADR 0017).
  if (tool.feature === "work_pm" && tool.risk !== "R0_read")
    throw new DomainError("MCP_TOOL_NOT_ALLOWED", 403);
  const current = await projectScope(p, scope.projectId);
  const owner = registeredToolOwner(tool.name);
  const effective = moduleScope(current, owner);
  if (!can(effective, tool.permission))
    throw new DomainError("MCP_TOOL_NOT_ALLOWED", 403);
  const module =
    owner === "platform" && tool.name === "knowledge_search"
      ? "knowledge"
      : owner;
  if (module && module !== "platform" && !d.modules.includes(module))
    throw new DomainError("MCP_TOOL_NOT_ALLOWED", 403);
  if (
    (d.mode === "read" && tool.risk !== "R0_read") ||
    (d.mode !== "execute" && tool.risk === "W0_internal") ||
    !p.scopes.has(
      tool.risk === "R0_read"
        ? "orbit:read"
        : tool.risk === "P_proposal"
          ? "orbit:propose"
          : "orbit:write",
    ) ||
    !(tool.mcpScopes ?? []).every((s) => p.scopes.has(s))
  )
    throw new DomainError("MCP_TOOL_NOT_ALLOWED", 403);
  return effective;
}

/** Central request attribution: delegated tools cannot impersonate an in-app user. */
export function delegatedRequester(payload: unknown) {
  const d = delegatedExecution.getStore();
  return d
    ? {
        kind: "mcp" as const,
        userId: d.userId,
        clientId: d.clientId,
        grantId: d.grantId,
        agentRunId: null,
        argsHash: hash(payload),
        taskId: d.taskId,
      }
    : null;
}
