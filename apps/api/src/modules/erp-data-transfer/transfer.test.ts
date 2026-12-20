import { describe, expect, it, vi } from "vitest";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { applyTransfer, optionsSchema, planTransfer } from "./transfer.ts";
import type { TransferAdapter } from "./types.ts";

const scope: Scope = {
  projectId: "test-project",
  workspaceId: "test-workspace",
  role: "owner",
  userId: "test-user",
};
const input = "Code;Name\n001;Updated";
const options = optionsSchema.parse({
  dataset: "articles",
  delimiter: ";",
  mapping: { sku: "Code", name: "Name" },
});
const fields = [
  { key: "sku", label: "SKU", required: true },
  { key: "name", label: "Name" },
];

function fixture() {
  const identities = {
    findUnique: vi.fn().mockResolvedValue(null),
    create: vi.fn(),
  };
  const tx = { erpTransferIdentity: identities } as unknown as DbTx;
  const apply = vi.fn<() => Promise<string>>().mockResolvedValue("id");
  let revision = "1";
  const adapter: TransferAdapter = {
    fields,
    permissions: [],
    list: async () => [],
    async prepare(_tx, _scope, row) {
      return {
        recordId: "id",
        key: row.sku!,
        revision,
        apply,
        before: { sku: row.sku!, name: "Original" },
        after: row,
      };
    },
  };
  return {
    tx,
    adapter,
    apply,
    identities,
    revise: () => {
      revision = "2";
    },
  };
}

describe("ERP transfer plan", () => {
  it("previews full differences without writing, and fingerprints revisions separately from values", async () => {
    const f = fixture();
    const before = await planTransfer(f.tx, scope, f.adapter, options, input);
    expect(before.entries[0]?.row).toMatchObject({
      status: "update",
      changes: [{ field: "name", before: "Original", after: "Updated" }],
    });
    expect(f.apply).not.toHaveBeenCalled();
    f.revise();
    const after = await planTransfer(f.tx, scope, f.adapter, options, input);
    expect(before.fingerprint).not.toBe(after.fingerprint);
    await expect(
      applyTransfer(f.tx, scope, f.adapter, options, "run", after),
    ).resolves.toMatchObject({ applied: 1 });
    expect(f.apply).toHaveBeenCalledOnce();
    expect(f.apply).toHaveBeenCalledWith("run:2");
  });

  it("blocks all rows that resolve to the same target", async () => {
    const f = fixture();
    const plan = await planTransfer(
      f.tx,
      scope,
      f.adapter,
      options,
      input + "\n002;Other",
    );
    expect(plan.counts.error).toBe(2);
    await expect(
      applyTransfer(f.tx, scope, f.adapter, options, "run", plan),
    ).rejects.toThrow("ERP_CSV_PREVIEW_CHANGED");
    expect(f.apply).not.toHaveBeenCalled();
  });

  it("previews and binds a source identity independently of native changes", async () => {
    const f = fixture();
    f.adapter.identityField = "sku";
    const identityOptions = optionsSchema.parse({
      ...options,
      sourceSystem: "Legacy ERP",
      mapping: { ...options.mapping, sourceId: "External ID" },
    });
    const plan = await planTransfer(
      f.tx,
      scope,
      f.adapter,
      identityOptions,
      "Code;Name;External ID\n001;Original;0007",
    );
    expect(plan.entries[0]?.row.changes).toEqual([
      { field: "sourceId", before: null, after: "0007" },
    ]);
    await applyTransfer(f.tx, scope, f.adapter, identityOptions, "run", plan);
    expect(f.apply).not.toHaveBeenCalled();
    expect(f.identities.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        sourceId: "0007",
        sourceSystem: "Legacy ERP",
        recordId: "id",
      }),
    });
  });
});
