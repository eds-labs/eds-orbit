import { describe, expect, it } from "vitest";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { effectiveRole, moduleScope } from "../src/platform/tenancy/module-roles.ts";

const member: Scope = { workspaceId: "workspace", projectId: "project", userId: "member", role: "viewer", moduleRoles: { sales: "editor", quality: "editor", hr: "none" } };
describe("cross-module scope authorization", () => {
  it("does not inherit another module's elevated role", () => {
    const sales = moduleScope(member, "sales");
    expect(sales.role).toBe("editor");
    expect(moduleScope(sales, "finance").role).toBe("viewer");
    expect(moduleScope(sales, "inventory").role).toBe("viewer");
    expect(moduleScope(sales, "platform").role).toBe("viewer");
    expect(moduleScope(moduleScope(member, "quality"), "work").role).toBe("viewer");
  });
  it("retains explicit denies and target overrides across multiple hops", () => {
    const finance = moduleScope(moduleScope(member, "sales"), "finance");
    expect(() => moduleScope(finance, "hr")).toThrow("MODULE_NOT_AVAILABLE");
    expect(moduleScope(finance, "sales").role).toBe("editor");
    expect(effectiveRole({ ...member, moduleRoles: { finance: "none" } }, "sales")).toBe("viewer");
  });
  it("does not couple newly configured module roles after migration", () => {
    expect(effectiveRole({ ...member, moduleRoles: { finance: "editor" } }, "sales")).toBe("viewer");
    expect(effectiveRole({ ...member, moduleRoles: { work: "none" } }, "hr")).toBe("viewer");
  });
  it("retains owner authority without synthesizing it from module overrides", () => {
    expect(moduleScope({ ...member, role: "owner" }, "hr").role).toBe("owner");
  });
});
