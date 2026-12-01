import { afterEach, describe, expect, it, vi } from "vitest";
import type { DbTx } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { installedModuleDefinitions, moduleCatalog } from "../../../packages/module-contracts/src/catalog.ts";
import { moduleRegistry, modules } from "../src/modules/registry.ts";
import { assertModuleEnabled, enabledModules } from "../src/platform/modules/enforcement.ts";
import { defaultEntitlements, setEntitlementsResolver } from "../src/platform/entitlements/entitlements.ts";
import { moduleScope, visibleModules } from "../src/platform/tenancy/module-roles.ts";
import { jobModuleDecision } from "../src/platform/jobs/module-access.ts";

// Exercise the real registered manifests, catalog flags, dependency ordering and
// production gates. Only persistence is replaced; no business handlers are mocked
// into existence. Domain workflow/RLS matrices remain separate integration tests.
const persistence = vi.hoisted(() => ({
  organization: [] as Array<{ moduleId: string; enabled: boolean }>,
}));
vi.mock("../../../packages/db/src/index.ts", async (original) => ({
  ...await original<object>(),
  authDb: { organizationModule: { findMany: async () => persistence.organization } },
}));
const owner: Scope = { workspaceId: "00000000-0000-4000-8000-000000000001", projectId: "00000000-0000-4000-8000-000000000002", userId: "matrix-owner", role: "owner" };
const member = { ...owner, userId: "matrix-member", role: "editor" as const };
const projectRows = () => modules.map((module) => ({ moduleId: module.id, enabled: false, updatedAt: new Date(), changedBy: null }));
const transaction = (rows: ReturnType<typeof projectRows>) => ({ projectModule: { findMany: async () => rows } }) as unknown as DbTx;
function requiredClosure(id: string, result = new Set<string>()) {
  if (result.has(id)) return result;
  result.add(id);
  for (const dependency of moduleRegistry().modules.find((module) => module.id === id)!.dependsOn)
    requiredClosure(dependency, result);
  return result;
}
afterEach(() => { setEntitlementsResolver(); persistence.organization = []; vi.unstubAllEnvs(); });

describe("all implemented modules: independent availability and rights matrix", () => {
  it("covers exactly the implemented authoritative registry, without planned products", () => {
    expect(modules).toHaveLength(21);
    expect(modules.map((module) => module.id).sort()).toEqual(installedModuleDefinitions.map((module) => module.id).sort());
  });

  it.each(modules.map((module) => [module.id]))("%s runs alone with only explicit hard dependencies and enforces every authority layer", async (id) => {
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "licensed");
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    // Webmail has an existing required isolated bridge, a platform prerequisite.
    vi.stubEnv("WEBMAIL_ORIGIN", "https://matrix-webmail.example.invalid");
    vi.stubEnv("WEBMAIL_BRIDGE_SECRET", "synthetic-matrix-bridge-secret");
    const required = requiredClosure(id);
    // Every optional integration with an installation switch is actually absent.
    // Legacy-source switches are off too unless required: an extracted module
    // must not depend accidentally on Finance/Work installation availability.
    for (const definition of installedModuleDefinitions)
      if (definition.installationFlag) vi.stubEnv(definition.installationFlag, required.has(definition.id) ? "true" : "false");
    let grants = new Set(required);
    setEntitlementsResolver(() => ({ ...defaultEntitlements(), modulesAllowed: grants }));
    const rows = projectRows();
    for (const row of rows) row.enabled = required.has(row.moduleId);
    persistence.organization = rows.map(({ moduleId, enabled }) => ({ moduleId, enabled }));
    const tx = transaction(rows);
    await expect(assertModuleEnabled(tx, owner, id)).resolves.toBeUndefined();
    expect(await enabledModules(tx, owner)).toEqual(required);
    expect(moduleScope(member, id).role).toBe("editor");

    // A grant never overrides an explicit individual denial, including shell/tools.
    const denied = { ...member, moduleRoles: { [id]: "none" as const } };
    await expect(assertModuleEnabled(tx, denied, id)).resolves.toBeUndefined();
    expect(() => moduleScope(denied, id)).toThrow("MODULE_NOT_AVAILABLE");
    expect(visibleModules(denied, await enabledModules(tx, denied))!.has(id)).toBe(false);

    // Both compatibility flag positions still enforce a missing resolved grant.
    grants = new Set([...required].filter((module) => module !== id));
    for (const flag of ["true", "false"]) {
      vi.stubEnv("ORBIT_MODULES", flag);
      await expect(assertModuleEnabled(tx, owner, id)).rejects.toMatchObject({ code: "MODULE_ENTITLEMENT_REQUIRED", status: 403 });
      expect(await jobModuleDecision(tx, owner, id, { queueClass: "matrix", handler: async () => undefined }, {})).toEqual({ mode: "blocked", reason: "MODULE_ENTITLEMENT_REQUIRED" });
    }
    grants = new Set(required);
    vi.stubEnv("ORBIT_MODULES", "true");

    persistence.organization.find((row) => row.moduleId === id)!.enabled = false;
    await expect(assertModuleEnabled(tx, owner, id)).rejects.toMatchObject({ code: "ORGANIZATION_MODULE_DISABLED" });
    persistence.organization.find((row) => row.moduleId === id)!.enabled = true;
    rows.find((row) => row.moduleId === id)!.enabled = false;
    await expect(assertModuleEnabled(tx, owner, id)).rejects.toMatchObject({ code: "MODULE_DISABLED" });
    rows.find((row) => row.moduleId === id)!.enabled = true;
    await expect(assertModuleEnabled(tx, owner, id)).resolves.toBeUndefined();

    // No implicit license acquisition/activation for mandatory dependencies.
    for (const dependency of moduleRegistry().modules.find((module) => module.id === id)!.dependsOn) {
      grants.delete(dependency);
      await expect(assertModuleEnabled(tx, owner, id)).rejects.toMatchObject({ code: "MODULE_DEPENDENCY_DISABLED" });
      expect((await enabledModules(tx, owner)).has(dependency)).toBe(false);
      grants.add(dependency);
    }
    const definition = installedModuleDefinitions.find((module) => module.id === id)!;
    if (definition.installationFlag) {
      vi.stubEnv(definition.installationFlag, "false");
      await expect(assertModuleEnabled(tx, owner, id)).rejects.toMatchObject({ status: 404 });
    }
  });

  it.each(moduleCatalog.filter((module) => module.status === "planned").map((module) => [module.id]))("%s cannot be made available by inventing activation/license rows", async (id) => {
    setEntitlementsResolver(() => ({ ...defaultEntitlements(), modulesAllowed: new Set([id]) }));
    persistence.organization = [{ moduleId: id, enabled: true }];
    const rows = [...projectRows(), { moduleId: id, enabled: true, updatedAt: new Date(), changedBy: null }];
    await expect(assertModuleEnabled(transaction(rows), owner, id)).rejects.toMatchObject({ code: "MODULE_NOT_FOUND" });
    expect((await enabledModules(transaction(rows), owner)).has(id)).toBe(false);
  });
});
