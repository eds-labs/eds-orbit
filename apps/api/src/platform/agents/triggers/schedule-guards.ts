import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import { projectBudgetRefusal } from "../../ai/budget.ts";
import { requireSpendMandate } from "../../ai/spend-mandate.ts";
import { entitled, type Entitlements } from "../../entitlements/entitlements.ts";
import { assertModuleEnabled } from "../../modules/enforcement.ts";
import { DomainError } from "../../shared.ts";
import { actorScope } from "../../tenancy/member-scope.ts";
import { AGENTS_MANAGE, can } from "../../tenancy/permissions.ts";
import { assertGrantable } from "../definitions/catalog.ts";
import { agentScheduleAutomationEnabled, agentPlatformEnabled } from "../definitions/flags.ts";
import { configHash, type AgentActivation, type AgentConfig } from "../definitions/schema.ts";
import { agentMonthSpend } from "../work-orders/spend.ts";

export function staticScheduleBlocker(entitlements: Entitlements) {
  if (!agentPlatformEnabled()) return "AGENT_PLATFORM_DISABLED";
  if (!agentScheduleAutomationEnabled()) return "AGENT_AUTOMATION_DISABLED";
  if (!entitled(entitlements, "agentsAutomation") || !entitled(entitlements, { triggerKind: "schedule" }))
    return "AGENT_SCHEDULE_ENTITLEMENT_REQUIRED";
  return null;
}

/** Checks authority without starting a provider call or reserving any spend. */
export async function assertScheduleAuthority(
  tx: DbTx,
  scope: Scope,
  agent: { id: string; config: AgentConfig; activation: AgentActivation },
  entitlements: Entitlements,
  at: Date,
) {
  const { config, activation } = agent;
  const blocker = staticScheduleBlocker(entitlements);
  if (blocker) throw new DomainError(blocker, 403);
  if (configHash(config) !== activation.configHash)
    throw new DomainError("AGENT_VERSION_CHANGED", 409);
  const sponsor = await actorScope(scope.workspaceId, scope.projectId, activation.sponsorUserId);
  if (!sponsor || !can(sponsor, AGENTS_MANAGE))
    throw new DomainError("AGENT_PRINCIPAL_FORBIDDEN", 403);
  for (const module of config.modules) {
    if (!entitled(entitlements, { module })) throw new DomainError("MODULE_ENTITLEMENT_REQUIRED", 403);
    await assertModuleEnabled(tx, scope, module);
  }
  if (config.model.override && !entitled(entitlements, { model: config.model.override }))
    throw new DomainError("AGENT_MODEL_ENTITLEMENT_REQUIRED", 403);
  await assertGrantable(tx, sponsor, config.tools, config.modules);
  const { limits } = await requireSpendMandate(tx, sponsor);
  const budgetRefusal = await projectBudgetRefusal(tx, scope, 1, limits, at);
  if (budgetRefusal) throw new DomainError(budgetRefusal, 409);
  if (await agentMonthSpend(tx, scope, agent.id, at) >= config.budget.monthlyCeilingMicros)
    throw new DomainError("AGENT_BUDGET_EXHAUSTED", 409);
}
