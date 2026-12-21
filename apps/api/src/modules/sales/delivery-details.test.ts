import { describe, expect, it, vi } from "vitest";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { resolveSalesShippingMethod } from "./delivery-details.ts";

const scope = { projectId: "project", workspaceId: "workspace" } as Scope;
const inherited = { id: "inherited", name: "Original method" };

describe("Sales shipping method", () => {
  it("preserves the original snapshot when omitted or reselected, and supports clearing it", async () => {
    const findFirst = vi.fn();
    const tx = { logisticsShippingMethod: { findFirst } } as unknown as DbTx;
    await expect(resolveSalesShippingMethod(tx, scope, undefined, inherited)).resolves.toBe(inherited);
    await expect(resolveSalesShippingMethod(tx, scope, inherited.id, inherited)).resolves.toBe(inherited);
    await expect(resolveSalesShippingMethod(tx, scope, null, inherited)).resolves.toBeNull();
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("resolves only active new methods in the same project and workspace", async () => {
    const method = { id: "new", name: "New method" };
    const findFirst = vi.fn().mockResolvedValueOnce(method).mockResolvedValueOnce(null);
    const tx = { logisticsShippingMethod: { findFirst } } as unknown as DbTx;
    await expect(resolveSalesShippingMethod(tx, scope, method.id, inherited)).resolves.toBe(method);
    expect(findFirst).toHaveBeenCalledWith({
      where: { workspaceId: "workspace", projectId: "project", id: method.id, active: true },
      select: { id: true, name: true },
    });
    await expect(resolveSalesShippingMethod(tx, scope, "missing")).rejects.toMatchObject({
      code: "SHIPPING_METHOD_UNAVAILABLE",
    });
  });
});
