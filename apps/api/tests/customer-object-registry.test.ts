import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DbTx } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
const guard = vi.hoisted(() => vi.fn());
vi.mock("../src/platform/modules/enforcement.ts", () => ({
  assertModuleEnabled: guard,
}));
import { DomainError } from "../src/shared.ts";
import {
  customerObjectProvider,
  customerObjectTargets,
  registerCustomerObjectProviders,
  type CustomerObjectProvider,
} from "../src/platform/modules/customer-objects.ts";
const tx = {} as DbTx;
const scope = {
  workspaceId: "workspace",
  projectId: "project",
  userId: "user",
  role: "owner",
} as Scope;
const provider: CustomerObjectProvider = {
  kind: "offer",
  resolve: vi.fn(),
  list: async () => [
    {
      kind: "offer",
      id: "offer",
      companyId: "company",
      title: "Released offer",
    },
  ],
};
describe("registered customer source availability", () => {
  beforeEach(() => {
    guard.mockReset();
    registerCustomerObjectProviders([{ owner: "sales", provider }]);
  });
  it("omits an unavailable dependency from discovery but denies direct access", async () => {
    guard.mockRejectedValue(new DomainError("MODULE_DEPENDENCY_DISABLED", 409));
    expect(await customerObjectTargets(tx, scope)).toEqual([]);
    await expect(
      customerObjectProvider(tx, scope, "offer"),
    ).rejects.toMatchObject({ code: "MODULE_DEPENDENCY_DISABLED" });
  });
  it("does not hide unrelated source conflicts", async () => {
    guard.mockRejectedValue(new DomainError("SOURCE_CONFLICT", 409));
    await expect(customerObjectTargets(tx, scope)).rejects.toMatchObject({
      code: "SOURCE_CONFLICT",
    });
  });
  it("exposes only the registered source after availability succeeds", async () => {
    guard.mockResolvedValue(undefined);
    expect(await customerObjectTargets(tx, scope)).toHaveLength(1);
    expect(guard).toHaveBeenCalledWith(tx, scope, "sales");
    await expect(
      customerObjectProvider(tx, scope, "document"),
    ).rejects.toMatchObject({ status: 404 });
  });
});
