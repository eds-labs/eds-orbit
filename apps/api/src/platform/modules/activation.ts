import { systemAudit } from "../administration/audit.ts";
import { authDb, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { ValidatedRegistry } from "../../../../../packages/module-contracts/src/index.ts";
import { audit, DomainError } from "../shared.ts";
import { moduleAvailable } from "./contributions.ts";
import { moduleDefinition } from "../../../../../packages/module-contracts/src/catalog.ts";
import { entitled, entitlementsFor, entitlementMode } from "../entitlements/entitlements.ts";

/** Legacy project switching UI flag; organization/product enforcement is unconditional. */
export function moduleSwitchingEnabled() {
  return loadConfig().ORBIT_MODULES === "true";
}

export type ModuleState = {
  id: string;
  displayName: { en: string; de: string };
  version: string;
  dependsOn: readonly string[];
  enabled: boolean;
  entitled: boolean;
  organizationEnabled: boolean;
  effectiveEnabled: boolean;
  blockedReasons: readonly string[];
  inheritedFrom?: string;
  /** True when an owner or the migration recorded the choice; false: registry default. */
  explicit: boolean;
  changedBy: string | null;
  changedAt: string | null;
};

/**
 * Every available module with its state in the project, in dependency
 * order. A module without a ProjectModule row has its registry default; an
 * unavailable module (WP5.1) is left out, so it also counts as disabled.
 */
export async function listModuleStates(
  tx: DbTx,
  scope: Scope,
  registry: ValidatedRegistry,
): Promise<ModuleState[]> {
  const rows = await tx.projectModule.findMany({
    where: { workspaceId: scope.workspaceId, projectId: scope.projectId },
  });
  const [rights, organizationRows] = await Promise.all([
    entitlementsFor(scope.workspaceId),
    authDb.organizationModule.findMany({ where: { workspaceId: scope.workspaceId } }),
  ]);
  const effective = new Set<string>();
  return registry.order.filter(moduleAvailable).map((id) => {
    const module = registry.modules.find((m) => m.id === id)!;
    const explicit = rows.find((r) => r.moduleId === id);
    const legacy = moduleDefinition(id)?.legacyModule;
    const row = explicit ?? (legacy ? rows.find((r) => r.moduleId === legacy) : undefined);
    const enabled = row ? row.enabled : module.defaultEnabled;
    // Existing default-enabled modules retain the historical flag-off behavior.
    // New extracted modules still honor their inherited/explicit opt-in choice.
    const projectEnabled = !moduleSwitchingEnabled() && module.defaultEnabled ? true : enabled;
    const licensed = entitled(rights, { module: id });
    const organizationEnabled = organizationRows.find((r) => r.moduleId === id)?.enabled ?? entitlementMode() === "internal";
    const blockedReasons: string[] = [];
    if (!licensed) blockedReasons.push("MODULE_ENTITLEMENT_REQUIRED");
    if (!organizationEnabled) blockedReasons.push("ORGANIZATION_MODULE_DISABLED");
    if (!projectEnabled) blockedReasons.push("MODULE_DISABLED");
    if (module.dependsOn.some((dep) => !effective.has(dep))) blockedReasons.push("MODULE_DEPENDENCY_DISABLED");
    if (!blockedReasons.length) effective.add(id);
    return {
      id, displayName: module.displayName, version: module.version, dependsOn: module.dependsOn,
      enabled, entitled: licensed, organizationEnabled, effectiveEnabled: !blockedReasons.length,
      blockedReasons, ...(row && !explicit && legacy ? { inheritedFrom: legacy } : {}),
      explicit: Boolean(explicit), changedBy: row?.changedBy ?? null,
      changedAt: row ? row.updatedAt.toISOString() : null,
    };
  });
}

/**
 * Enables or disables a module for the project. Enabling needs every module
 * it depends on enabled; disabling is refused while an enabled module
 * depends on it. Nothing is deleted: the row records the choice.
 */
export async function setModuleEnabled(
  tx: DbTx,
  scope: Scope,
  registry: ValidatedRegistry,
  moduleId: string,
  enabled: boolean,
): Promise<ModuleState[]> {
  const module = registry.modules.find((m) => m.id === moduleId);
  if (!module || !moduleAvailable(moduleId))
    throw new DomainError("MODULE_NOT_FOUND", 404);
  // A personal space runs no business module (ADR 0022).
  const project = await tx.project.findFirst({
    where: { id: scope.projectId, workspaceId: scope.workspaceId },
    select: { kind: true },
  });
  if (project?.kind === "personal")
    throw new DomainError("PERSONAL_SPACE_NO_MODULES", 409);
  const states = await listModuleStates(tx, scope, registry);
  const current = states.find((s) => s.id === moduleId)!;
  if (enabled) {
    if (!current.entitled) throw new DomainError("MODULE_ENTITLEMENT_REQUIRED", 403);
    if (!current.organizationEnabled) throw new DomainError("ORGANIZATION_MODULE_DISABLED", 409);
    const missing = module.dependsOn.filter(
      (dep) => !states.find((s) => s.id === dep)?.effectiveEnabled,
    );
    if (missing.length)
      throw new DomainError("MODULE_DEPENDENCY_DISABLED", 409);
  } else {
    const dependents = states.filter(
      (s) => s.enabled && s.dependsOn.includes(moduleId),
    );
    if (dependents.length) throw new DomainError("MODULE_REQUIRED", 409);
  }
  if (current.explicit && current.enabled === enabled) return states;
  await tx.projectModule.upsert({
    where: {
      workspaceId_projectId_moduleId: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        moduleId,
      },
    },
    create: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      moduleId,
      enabled,
      moduleVersion: module.version,
      changedBy: scope.userId,
    },
    update: { enabled, moduleVersion: module.version, changedBy: scope.userId },
  });
  await audit(
    tx,
    scope,
    enabled ? "module.enabled" : "module.disabled",
    moduleId,
    { previous: current.enabled, explicitBefore: current.explicit },
  );
  return listModuleStates(tx, scope, registry);
}

/** Records the registry defaults for a new project, as the migration did for existing ones. */
export async function recordDefaultModules(
  tx: DbTx,
  scope: Scope,
  registry: ValidatedRegistry,
) {
  await tx.projectModule.createMany({
    data: registry.modules
      .filter((m) => moduleAvailable(m.id))
      .map((m) => ({
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        moduleId: m.id,
        enabled: m.defaultEnabled,
        moduleVersion: m.version,
        changedBy: scope.userId,
      })),
    skipDuplicates: true,
  });
}

export type OrganizationModuleScope = Pick<Scope, "workspaceId" | "userId">;

async function requireOrganizationOwner(scope: OrganizationModuleScope, tx: Pick<DbTx, "workspaceMember" | "user"> = authDb) {
  const [member, user] = await Promise.all([
    tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: scope.workspaceId, userId: scope.userId } } }),
    tx.user.findUnique({ where: { id: scope.userId }, select: { banned: true } }),
  ]);
  if (!member || member.role !== "owner" || !user || user.banned) throw new DomainError("FORBIDDEN", 403);
}

/** Organization control plane, separate from project membership and business data. */
export async function listOrganizationModuleStates(scope: OrganizationModuleScope, registry: ValidatedRegistry) {
  await requireOrganizationOwner(scope);
  const [rows, rights] = await Promise.all([
    authDb.organizationModule.findMany({ where: { workspaceId: scope.workspaceId } }),
    entitlementsFor(scope.workspaceId),
  ]);
  return {
    license: rights.license ?? null,
    modules: registry.modules.filter((m) => moduleAvailable(m.id)).map((module) => ({
      id: module.id, displayName: module.displayName, dependsOn: module.dependsOn,
      enabled: rows.find((r) => r.moduleId === module.id)?.enabled ?? entitlementMode() === "internal",
      entitled: entitled(rights, { module: module.id }),
      explicit: rows.some((r) => r.moduleId === module.id),
    })),
  };
}

/** No dependency is activated or licensed as a side effect. */
export async function setOrganizationModuleEnabled(scope: OrganizationModuleScope, registry: ValidatedRegistry, moduleId: string, enabled: boolean) {
  const module = registry.modules.find((m) => m.id === moduleId);
  if (!module || !moduleAvailable(moduleId)) throw new DomainError("MODULE_NOT_FOUND", 404);
  const { lockWorkspace } = await import("../administration/memberships.ts");
  await authDb.$transaction(async (tx) => {
    await lockWorkspace(tx, scope.workspaceId);
    await requireOrganizationOwner(scope, tx);
    const rows = await tx.organizationModule.findMany({ where: { workspaceId: scope.workspaceId } });
    const active = (id: string) => rows.find((r) => r.moduleId === id)?.enabled ?? entitlementMode() === "internal";
    if (enabled) {
      const rights = await entitlementsFor(scope.workspaceId);
      if (!entitled(rights, { module: moduleId })) throw new DomainError("MODULE_ENTITLEMENT_REQUIRED", 403);
      if (module.dependsOn.some((id) => !active(id) || !entitled(rights, { module: id }))) throw new DomainError("MODULE_DEPENDENCY_DISABLED", 409);
    } else if (registry.modules.some((m) => active(m.id) && m.dependsOn.includes(moduleId))) {
      throw new DomainError("MODULE_REQUIRED", 409);
    }
    const previous = active(moduleId);
    await tx.organizationModule.upsert({
      where: { workspaceId_moduleId: { workspaceId: scope.workspaceId, moduleId } },
      create: { workspaceId: scope.workspaceId, moduleId, enabled, changedBy: scope.userId },
      update: { enabled, changedBy: scope.userId },
    });
    await systemAudit({ actorId: scope.userId, action: enabled ? "organization.module.enabled" : "organization.module.disabled", targetType: "workspace", targetId: scope.workspaceId, workspaceId: scope.workspaceId, metadata: { moduleId, previous } }, tx);
  });
  return listOrganizationModuleStates(scope, registry);
}
