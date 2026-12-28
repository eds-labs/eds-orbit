import { describe, expect, it } from "vitest";
import { installedModuleDefinitions } from "../../../../../packages/module-contracts/src/catalog";
import { registeredWebModuleManifests, webRegistry } from "@/modules/registry";
import { locate, moduleShown, rewriteLegacyHref, routeTable, MODULE_ROUTE_ALIASES } from "./routes";
const table = routeTable(webRegistry);
describe("modular architecture compatibility routes", () => {
  it("resolves legacy project bookmarks to their canonical owner with query/hash", () => {
    for (const [old, canonical] of Object.entries(MODULE_ROUTE_ALIASES)) {
      const place = locate(`/p/project/${old}`, table);
      expect(place.kind, old).toBe("redirect");
      if (place.kind === "redirect") expect(place.route.moduleId).toBe(canonical);
      expect(rewriteLegacyHref(table, "project", `/p/project/${old}?record=abc#details`)).toBe(`/p/project/${canonical}?record=abc#details`);
    }
    expect(rewriteLegacyHref(table, "project", "/p/project/work/collaboration?mailbox=one#details")).toBe("/p/project/work/integrations?mailbox=one#details");
  });
  it("uses effective license/org/project decision without granting a denied member", () => {
    expect(moduleShown([{ id: "hr", enabled: true, effectiveEnabled: false, access: "owner" }], "hr", true)).toBe(false);
    expect(moduleShown([{ id: "hr", enabled: true, effectiveEnabled: true, access: "none" }], "hr", true)).toBe(false);
    expect(moduleShown([{ id: "hr", enabled: true, effectiveEnabled: true, access: "editor" }], "hr", true)).toBe(true);
    expect(moduleShown([], "hr", true)).toBe(false);
  });
  it("derives serializable UI manifests from the same authoritative catalog", () => {
    const manifests = registeredWebModuleManifests();
    expect(manifests.map(m => m.id)).toEqual(webRegistry.modules.map(m => m.id));
    expect(manifests.map(m => m.id).sort()).toEqual(installedModuleDefinitions.map(m => m.id).sort());
    expect(manifests.find(m => m.id === "purchasing")?.uiRoutes[0]?.path).toBe("");
    expect(JSON.stringify(manifests)).not.toContain('"component"');
    expect(manifests.find(m => m.id === "assets")?.uiRoutes[0]?.path).toBe("");
  });
  it("registers Representatives without adding project views", () => {
    const module = webRegistry.modules.find(({ id }) => id === "representatives");
    expect(module).toMatchObject({ optIn: true, minAccess: "editor", views: [] });
    expect(table.moduleIds).toContain("representatives");
    expect(table.routes.some(({ moduleId }) => moduleId === "representatives")).toBe(false);
  });
  it("registers the Commerce views and keeps Service uninstalled", () => {
    expect(webRegistry.modules.find(({ id }) => id === "commerce")).toMatchObject({
      optIn: true,
      minAccess: "editor",
    });
    expect(table.moduleIds).toContain("commerce");
    expect(table.routes.filter(({ moduleId }) => moduleId === "commerce").map(({ path }) => path)).toEqual(expect.arrayContaining(["", "channels", "accounts", "installations", "catalog", "category-mappings", "attribute-mappings"]));
    expect(table.moduleIds).not.toContain("service");
  });
  it("separates operating assets from media", () => {
    expect(table.routes.find(route => route.key === "assets")?.moduleId).toBe("marketing");
    expect(table.routes.find(route => route.key === "assets.home")?.moduleId).toBe("assets");
  });
});
