import { describe, expect, it } from "vitest";
import { moduleCatalog, installedModuleDefinitions, moduleDefinition, validateModuleCatalog } from "./catalog.ts";

describe("authoritative product catalog", () => {
  it("keeps future products uninstalled and preserves existing SEO and Issues", () => {
    expect(installedModuleDefinitions.map(module => module.id)).toEqual(expect.arrayContaining(["seo", "issues", "customer-portal", "hr", "sales"]));
    for (const id of ["commerce", "service", "representatives"]) expect(installedModuleDefinitions.some(module => module.id === id)).toBe(false);
    expect(moduleDefinition("unknown")).toBeUndefined();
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
