import { scoped, scopedRead, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../shared.ts";
import { listModuleStates, moduleSwitchingEnabled } from "./activation.ts";
import { moduleAvailable, moduleUnavailableCode, registeredRegistry } from "./contributions.ts";

/** Effective product availability, before the independent member/object permission checks. */
export async function enabledModules(tx: DbTx, scope: Scope): Promise<ReadonlySet<string>> {
  const states = await listModuleStates(tx, scope, registeredRegistry());
  return new Set(states.filter((s) => s.effectiveEnabled).map((s) => s.id));
}

/** All execution channels use this check, independently of ORBIT_MODULES. */
export async function assertModuleEnabled(tx: DbTx, scope: Scope, owner: string | undefined) {
  if (!owner || owner === "platform") return;
  const registry = registeredRegistry();
  if (!registry.modules.some((m) => m.id === owner)) throw new DomainError("MODULE_NOT_FOUND", 404);
  if (!moduleAvailable(owner)) throw new DomainError(moduleUnavailableCode(owner), 404);
  const state = (await listModuleStates(tx, scope, registry)).find((m) => m.id === owner);
  if (!state) throw new DomainError("MODULE_NOT_FOUND", 404);
  if (state.blockedReasons.includes("MODULE_DISABLED")) throw new DomainError(moduleSwitchingEnabled() ? "MODULE_DISABLED" : moduleUnavailableCode(owner), 404);
  if (!state.entitled) throw new DomainError("MODULE_ENTITLEMENT_REQUIRED", 403);
  if (!state.organizationEnabled) throw new DomainError("ORGANIZATION_MODULE_DISABLED", 404);
  if (!state.effectiveEnabled) throw new DomainError("MODULE_DEPENDENCY_DISABLED", 409);
}

declare module "fastify" {
  interface FastifyContextConfig {
    orbitReadOnlyModuleCheck?: true;
  }
}

export async function assertModuleEnabledFor(
  scope: Scope,
  owner: string | undefined,
  readOnly = false,
) {
  if (!owner || owner === "platform") return;
  const transact = readOnly ? scopedRead : scoped;
  await transact(scope.workspaceId, scope.projectId, (tx) =>
    assertModuleEnabled(tx, scope, owner),
  );
}

/** A boolean projection for optional integrations; infrastructure errors are not hidden. */
export async function moduleActive(tx: DbTx, scope: Scope, owner: string) {
  try { await assertModuleEnabled(tx, scope, owner); return true; }
  catch (error) {
    if (error instanceof DomainError && [403, 404, 409].includes(error.status)) return false;
    throw error;
  }
}
