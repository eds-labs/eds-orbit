import { describe, expect, it } from "vitest";
import { moduleCatalog, installedModuleDefinitions, moduleDefinition, validateModuleCatalog } from "./catalog.ts";

describe("authoritative product catalog", () => {
  it("keeps future products uninstalled and preserves existing SEO and Issues", () => {
    expect(installedModuleDefinitions.map(module => module.id)).toEqual(expect.arrayContaining(["seo", "issues", "customer-portal", "hr", "sales"]));
    expect(installedModuleDefinitions.some(module => module.id === "service")).toBe(false);
    expect(moduleDefinition("unknown")).toBeUndefined();
  });
  it("registers Representatives as an independent optional installation", () => {
    expect(installedModuleDefinitions.find(({ id }) => id === "representatives")).toMatchObject({
      version: "1.0.0",
      licensable: true,
      entitlementKey: "module:representatives",
      projectScoped: true,
      installationFlag: "ORBIT_REPRESENTATIVES",
      dependsOn: [],
      optionalIntegrations: ["crm", "sales", "finance"],
    });
  });
  it("registers Commerce with an independent project-scoped entitlement", () => {
    expect(installedModuleDefinitions.find(({ id }) => id === "commerce")).toMatchObject({
      licensable: true,
      entitlementKey: "module:commerce",
      projectScoped: true,
      installationFlag: "ORBIT_COMMERCE",
      dependsOn: [],
      optionalIntegrations: ["crm", "sales", "inventory", "logistics", "finance"],
    });
    expect(installedModuleDefinitions.filter(({ dependsOn }) => dependsOn.includes("commerce"))).toEqual([]);
  });
  it("does not make service sales, HR or representatives depend on Inventory/Work", () => {
    expect(moduleDefinition("sales")!.dependsOn).not.toContain("inventory");
    expect(moduleDefinition("hr")!.dependsOn).not.toContain("work");
    expect(moduleDefinition("representatives")!.dependsOn).not.toContain("inventory");
    expect(moduleDefinition("inventory")!.dependsOn).not.toContain("commerce");
  });
  it("rejects unknown optional dependencies and hard cycles", () => {
    const source = moduleDefinition("hr")!;
    expect(() => validateModuleCatalog([{ ...source, optionalIntegrations: ["missing"] }])).toThrow("DEPENDENCY_INVALID");
    const base = moduleCatalog.map(module => ({ ...module, dependsOn: module.id === "hr" ? ["work"] : module.id === "work" ? ["hr"] : module.dependsOn }));
    expect(() => validateModuleCatalog(base)).toThrow("DEPENDENCY_CYCLE");
  });
  it("keeps migration inheritance separate from paid dependencies", () => {
    for (const module of installedModuleDefinitions.filter(module => module.legacyModule)) {
      expect(module.dependsOn).not.toContain(module.legacyModule);
      expect(module.entitlementKey).toBe(`module:${module.id}`);
    }
  });
});

describe("business navigation metadata", () => {
  it("assigns each product once without changing technical module groups or dependencies", () => {
    for (const module of moduleCatalog) {
      expect(module.navigation.area).toBeTruthy();
      expect(module.navigation.order).toBeGreaterThanOrEqual(0);
    }
    expect(moduleCatalog.filter(module => module.navigation.mode === "landing").map(module => module.id).sort()).toEqual(["ads", "analytics", "cms", "commerce", "issues", "knowledge", "marketing", "seo", "social"]);
    expect(moduleDefinition("marketing")?.group).toBe("marketing-communication");
    expect(moduleDefinition("marketing")?.navigation.area).toBe("marketing");
  });
  it("rejects malformed business area definitions", () => {
    const source = moduleDefinition("hr")!;
    expect(() => validateModuleCatalog([{ ...source, legacyModule: undefined, navigation: { ...source.navigation, order: -1 } }])).toThrow("NAVIGATION_INVALID");
  });
});
