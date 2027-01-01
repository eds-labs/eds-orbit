import { afterEach, describe, expect, it, vi } from "vitest";
import type { DbTx } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { registeredJobOwner } from "../src/platform/modules/contributions.ts";
import { moduleRegistry } from "../src/modules/registry.ts";
import { assertModuleEnabled, enabledModules } from "../src/platform/modules/enforcement.ts";
import { defaultEntitlements, entitlementsFor, setEntitlementsResolver } from "../src/platform/entitlements/entitlements.ts";
import { listModuleStates } from "../src/platform/modules/activation.ts";
import { jobModuleDecision } from "../src/platform/jobs/module-access.ts";

const state = vi.hoisted(() => ({ organization: [] as Array<{ moduleId: string; enabled: boolean }> }));
vi.mock("../../../packages/db/src/index.ts", async (original) => ({
  ...await original<object>(),
  authDb: {
    organizationModule: { findMany: async () => state.organization },
    organizationEntitlement: { findUnique: async () => null },
  },
}));
const scope: Scope = { workspaceId: "00000000-0000-4000-8000-000000000001", projectId: "00000000-0000-4000-8000-000000000002", userId: "test", role: "owner" };
const tx = (rows: Array<{ moduleId: string; enabled: boolean }> = []) => ({ projectModule: { findMany: async () => rows.map((r) => ({ ...r, updatedAt: new Date(), changedBy: null })) } }) as unknown as DbTx;
const allow = (...modules: string[]) => setEntitlementsResolver(() => ({ ...defaultEntitlements(), modulesAllowed: new Set(modules) }));
afterEach(() => { setEntitlementsResolver(); state.organization = []; vi.unstubAllEnvs(); });

describe("module licensing across execution paths", () => {
  it("owns management-only index queues in Knowledge while keeping ingestion shared", () => {
    moduleRegistry();
    for (const queue of ["reindex", "index_evaluation", "index_evaluation_set"])
      expect(registeredJobOwner(queue)).toBe("knowledge");
    for (const queue of ["ingestion", "embedding"])
      expect(registeredJobOwner(queue)).toBe("platform");
  });
  it.each(["false", "true"])("does not let owner rights or ORBIT_MODULES=%s bypass a missing license", async (flag) => {
    vi.stubEnv("ORBIT_MODULES", flag); allow("knowledge");
    await expect(assertModuleEnabled(tx(), scope, "marketing")).rejects.toMatchObject({ code: "MODULE_ENTITLEMENT_REQUIRED", status: 403 });
    expect(await enabledModules(tx(), scope)).toEqual(new Set(["knowledge"]));
  });
  it("fails closed for unknown modules", async () => {
    await expect(assertModuleEnabled(tx(), scope, "unregistered")).rejects.toMatchObject({ code: "MODULE_NOT_FOUND" });
  });
  it("does not grant a hard dependency as a side effect of a module license", async () => {
    allow("marketing");
    await expect(assertModuleEnabled(tx(), scope, "marketing")).rejects.toMatchObject({ code: "MODULE_DEPENDENCY_DISABLED" });
    expect((await enabledModules(tx(), scope)).has("knowledge")).toBe(false);
  });
  it("organization deactivation blocks every project even with legacy switching off", async () => {
    vi.stubEnv("ORBIT_MODULES", "false"); allow("knowledge", "marketing");
    state.organization = [{ moduleId: "marketing", enabled: false }];
    await expect(assertModuleEnabled(tx(), scope, "marketing")).rejects.toMatchObject({ code: "ORGANIZATION_MODULE_DISABLED" });
  });
  it("licensed mode requires explicit organization activation", async () => {
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "licensed"); allow("knowledge", "marketing");
    expect(await enabledModules(tx(), scope)).toEqual(new Set());
    state.organization = [{ moduleId: "knowledge", enabled: true }, { moduleId: "marketing", enabled: true }];
    await expect(assertModuleEnabled(tx(), scope, "marketing")).resolves.toBeUndefined();
  });
  it("grants internal Purchasing to one organization and preserves activation checks", async () => {
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_PURCHASING", "true");
    vi.stubEnv("ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID", scope.workspaceId);
    const anotherScope = { ...scope, workspaceId: "00000000-0000-4000-8000-000000000003" };
    const purchasingOn = tx([{ moduleId: "purchasing", enabled: true }]);

    expect((await entitlementsFor(scope.workspaceId)).license?.modules.purchasing).toBe("active");
    await expect(assertModuleEnabled(purchasingOn, scope, "purchasing")).resolves.toBeUndefined();
    await expect(assertModuleEnabled(purchasingOn, anotherScope, "purchasing")).rejects.toMatchObject({ code: "MODULE_ENTITLEMENT_REQUIRED" });
    await expect(assertModuleEnabled(tx(), scope, "purchasing")).rejects.toMatchObject({ code: "MODULE_DISABLED" });

    state.organization = [{ moduleId: "purchasing", enabled: false }];
    await expect(assertModuleEnabled(purchasingOn, scope, "purchasing")).rejects.toMatchObject({ code: "ORGANIZATION_MODULE_DISABLED" });
    state.organization = [];
    vi.stubEnv("ORBIT_PURCHASING", "false");
    await expect(assertModuleEnabled(purchasingOn, scope, "purchasing")).rejects.toMatchObject({ code: "PURCHASING_DISABLED" });
  });

  it("ignores the targeted Purchasing configuration in licensed mode", async () => {
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "licensed");
    vi.stubEnv("ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID", scope.workspaceId);
    const entitlements = await entitlementsFor(scope.workspaceId);
    expect(entitlements.license?.state).toBe("unavailable");
    expect(entitlements.modulesAllowed?.has("purchasing")).toBe(false);
  });

  it("grants internal Analytics to exactly the approved organization without bypassing activation", async () => {
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_ANALYTICS", "true");
    vi.stubEnv("ORBIT_INTERNAL_ANALYTICS_WORKSPACE_ID", scope.workspaceId);
    const anotherScope = { ...scope, workspaceId: "00000000-0000-4000-8000-000000000003" };
    const analyticsOn = tx([{ moduleId: "analytics", enabled: true }]);
    expect(defaultEntitlements().modulesAllowed?.has("analytics")).toBe(false);
    expect((await entitlementsFor(scope.workspaceId)).license?.modules.analytics).toBe("active");
    await expect(assertModuleEnabled(analyticsOn, scope, "analytics")).resolves.toBeUndefined();
    await expect(assertModuleEnabled(analyticsOn, anotherScope, "analytics")).rejects.toMatchObject({code:"MODULE_ENTITLEMENT_REQUIRED"});
    await expect(assertModuleEnabled(tx(), scope, "analytics")).rejects.toMatchObject({code:"MODULE_DISABLED"});
    state.organization = [{moduleId:"analytics",enabled:false}];
    await expect(assertModuleEnabled(analyticsOn, scope, "analytics")).rejects.toMatchObject({code:"ORGANIZATION_MODULE_DISABLED"});
    state.organization = [];
    vi.stubEnv("ORBIT_ANALYTICS", "false");
    await expect(assertModuleEnabled(analyticsOn, scope, "analytics")).rejects.toMatchObject({code:"ANALYTICS_DISABLED"});
    vi.stubEnv("ORBIT_ANALYTICS", "true");
    vi.stubEnv("ORBIT_INTERNAL_ANALYTICS_WORKSPACE_ID", "");
    await expect(assertModuleEnabled(analyticsOn, scope, "analytics")).rejects.toMatchObject({code:"MODULE_ENTITLEMENT_REQUIRED"});
  });

  it("never applies the internal Analytics grant to missing licensed evidence", async () => {
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "licensed");
    vi.stubEnv("ORBIT_INTERNAL_ANALYTICS_WORKSPACE_ID", scope.workspaceId);
    const rights = await entitlementsFor(scope.workspaceId);
    expect(rights.license?.state).toBe("unavailable");
    expect(rights.modulesAllowed?.has("analytics")).toBe(false);
  });

  it("requires independent installation, entitlement, organization and project activation for Commerce", async () => {
    vi.stubEnv("ORBIT_COMMERCE", undefined);
    vi.stubEnv("ORBIT_MODULES", "false");
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "licensed");
    const enabled = tx([{ moduleId: "commerce", enabled: true }]);
    state.organization = [{ moduleId: "commerce", enabled: true }];
    allow("commerce");
    await expect(assertModuleEnabled(enabled, scope, "commerce")).rejects.toMatchObject({ status: 404 });

    vi.stubEnv("ORBIT_COMMERCE", "true");
    expect(defaultEntitlements().modulesAllowed?.has("commerce")).toBe(false);
    setEntitlementsResolver();
    await expect(assertModuleEnabled(enabled, scope, "commerce")).rejects.toMatchObject({
      code: "MODULE_ENTITLEMENT_REQUIRED",
      status: 403,
    });

    allow("commerce");
    state.organization = [];
    await expect(assertModuleEnabled(enabled, scope, "commerce")).rejects.toMatchObject({ code: "ORGANIZATION_MODULE_DISABLED" });

    state.organization = [{ moduleId: "commerce", enabled: true }];
    await expect(assertModuleEnabled(tx(), scope, "commerce")).rejects.toMatchObject({ code: "MODULE_DISABLED" });
    await expect(assertModuleEnabled(enabled, scope, "commerce")).resolves.toBeUndefined();
    expect(await enabledModules(enabled, scope)).toEqual(new Set(["commerce"]));
  });

  it("grants internal Commerce only to the configured organization and preserves activation checks", async () => {
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_COMMERCE", "true");
    vi.stubEnv("ORBIT_INTERNAL_COMMERCE_WORKSPACE_ID", scope.workspaceId);
    const otherScope = { ...scope, workspaceId: "00000000-0000-4000-8000-000000000003" };
    const commerceOn = tx([{ moduleId: "commerce", enabled: true }]);

    expect((await entitlementsFor(scope.workspaceId)).license?.modules.commerce).toBe("active");
    await expect(assertModuleEnabled(commerceOn, otherScope, "commerce")).rejects.toMatchObject({ code: "MODULE_ENTITLEMENT_REQUIRED" });
    await expect(assertModuleEnabled(tx(), scope, "commerce")).rejects.toMatchObject({ code: "MODULE_DISABLED" });

    state.organization = [{ moduleId: "commerce", enabled: false }];
    await expect(assertModuleEnabled(commerceOn, scope, "commerce")).rejects.toMatchObject({ code: "ORGANIZATION_MODULE_DISABLED" });
    state.organization = [];
    await expect(assertModuleEnabled(commerceOn, scope, "commerce")).resolves.toBeUndefined();

    vi.stubEnv("ORBIT_INTERNAL_COMMERCE_WORKSPACE_ID", "");
    await expect(assertModuleEnabled(commerceOn, scope, "commerce")).rejects.toMatchObject({ code: "MODULE_ENTITLEMENT_REQUIRED" });
  });

  it("requires signed evidence for Commerce in licensed mode", async () => {
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "licensed");
    vi.stubEnv("ORBIT_INTERNAL_COMMERCE_WORKSPACE_ID", scope.workspaceId);

    const rights = await entitlementsFor(scope.workspaceId);
    expect(rights.license?.state).toBe("unavailable");
    expect(rights.modulesAllowed?.has("commerce")).toBe(false);
  });

  it("reactivation returns access without changing domain records", async () => {
    vi.stubEnv("ORBIT_MODULES", "true"); allow("knowledge", "marketing");
    const rows = [{ moduleId: "marketing", enabled: false }];
    expect((await enabledModules(tx(rows), scope)).has("marketing")).toBe(false);
    rows[0]!.enabled = true;
    expect((await enabledModules(tx(rows), scope)).has("marketing")).toBe(true);
    expect(rows).toEqual([{ moduleId: "marketing", enabled: true }]);
  });
  it("rechecks revocation for a queued job and never runs its normal handler", async () => {
    allow("knowledge", "marketing");
    const handler = vi.fn();
    const definition = { queueClass: "synthetic", handler };
    expect(await jobModuleDecision(tx(), scope, "marketing", definition, {})).toEqual({ mode: "operate" });
    allow("knowledge");
    expect(await jobModuleDecision(tx(), scope, "marketing", definition, {})).toEqual({ mode: "blocked", reason: "MODULE_ENTITLEMENT_REQUIRED" });
    expect(handler).not.toHaveBeenCalled();
  });
  it("only a registered durable-effect predicate selects a separate reconciliation handler", async () => {
    allow("knowledge");
    const definition = { queueClass: "synthetic", handler: vi.fn(), reconciliation: { eligible: async (_tx: DbTx, _scope: Scope, job: Record<string, unknown>) => job.transmittedId === "persisted-effect", handler: vi.fn() } };
    expect(await jobModuleDecision(tx(), scope, "marketing", definition, {})).toMatchObject({ mode: "blocked" });
    expect(await jobModuleDecision(tx(), scope, "marketing", definition, { transmittedId: "persisted-effect" })).toEqual({ mode: "reconcile" });
    expect(await jobModuleDecision(tx(), scope, "unknown", definition, { transmittedId: "persisted-effect" })).toMatchObject({ mode: "blocked" });
  });
  it("advertises requested activation separately from effective availability", async () => {
    allow("knowledge");
    const marketing = (await listModuleStates(tx(), scope, moduleRegistry())).find((m) => m.id === "marketing");
    expect(marketing).toMatchObject({ enabled: true, entitled: false, effectiveEnabled: false, blockedReasons: ["MODULE_ENTITLEMENT_REQUIRED"] });
  });
});
