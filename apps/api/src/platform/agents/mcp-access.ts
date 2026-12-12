import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { z } from "zod";
import type { McpPrincipal } from "../mcp/principal.ts";
import { AGENTS_SCOPE, MODULE_CONTENT_SCOPES } from "../mcp/scopes.ts";
import { principalModules } from "../mcp/visibility.ts";
import {
  registeredAgentTemplates,
  registeredTools,
} from "../modules/contributions.ts";
import { agentPlatformEnabled } from "./work-orders/service.ts";

export const agentMcpEnabled = () =>
  agentPlatformEnabled() && loadConfig().ORBIT_MCP_AGENTS === "true";

export const agentMcpProposalsEnabled = () =>
  agentMcpEnabled() && loadConfig().ORBIT_MCP_PROPOSALS === "true";

export const agentAccess = z.object({
  modules: z.array(z.string()),
  tools: z.array(z.string()),
  templateKey: z.string().nullable().optional(),
});

export type AgentAccess = z.infer<typeof agentAccess>;

export const accessRequirements = z.strictObject({
  modules: z.array(z.string()),
  scopes: z.array(z.string()),
});

export type AccessRequirements = z.infer<typeof accessRequirements>;

/** The connection must cover the whole object, including both agent versions
 * or a run's frozen capabilities, and any extra content scope on those tools. */
export function agentMcpRequirements(
  ...configs: Array<AgentAccess | null>
): AccessRequirements {
  const modules = new Set<string>();
  const scopes = new Set<string>([AGENTS_SCOPE]);
  const tools = new Map(registeredTools().map((tool) => [tool.name, tool]));
  for (const config of configs) {
    if (!config) continue;
    for (const module of config.modules) modules.add(module);
    if (config.templateKey) {
      const owner = registeredAgentTemplates().find(
        (template) => template.key === config.templateKey,
      )?.module;
      if (owner && owner !== "platform") modules.add(owner);
    }
    for (const name of config.tools)
      for (const scope of tools.get(name)?.mcpScopes ?? []) scopes.add(scope);
  }
  for (const module of modules) {
    const scope = MODULE_CONTENT_SCOPES[module];
    if (scope) scopes.add(scope);
  }
  return { modules: [...modules].sort(), scopes: [...scopes].sort() };
}

export async function agentMcpAccess(
  tx: DbTx,
  scope: Scope,
  principal: McpPrincipal,
) {
  const modules = new Set(await principalModules(principal, scope, tx));
  return {
    allows(requirements: AccessRequirements) {
      return (
        requirements.modules.every((module) => modules.has(module)) &&
        requirements.scopes.every((consent) => principal.scopes.has(consent))
      );
    },
  };
}

export type AgentMcpAccess = Awaited<ReturnType<typeof agentMcpAccess>>;
