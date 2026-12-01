import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped, closeDatabase } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { createAgent } from "../src/platform/agents/definitions/service.ts";
import { defaultEntitlements, setEntitlementsResolver } from "../src/platform/entitlements/entitlements.ts";

const enabled = Boolean(process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL);
const config = {
  name: "Quota test", description: "Synthetic", templateKey: null, instructions: "Read sources.",
  modules: ["knowledge"], tools: ["knowledge_sources"], knowledge: null, mode: "read",
  model: { override: null }, limits: { maxModelCalls: 1, maxToolCalls: 1, wallSeconds: 60, maxRunsPerDay: 1, maxConcurrent: 1 },
  budget: { monthlyCeilingMicros: 1000, runCeilingMicros: 1000 }, triggers: [{ kind: "manual" }], delegateTo: [], outputs: { notify: ["sponsor"], onFailure: "notify" },
};

describe.skipIf(!enabled)("atomic organization resource limits", () => {
  let userId: string, workspaceId: string;
  const scopes: Scope[] = [];
  beforeAll(async () => {
    userId = randomUUID();
    await authDb.user.create({ data: { id: userId, name: "Quota owner", email: `${userId}@example.invalid` } });
    const workspace = await authDb.workspace.create({ data: { name: "Quota organization", members: { create: { userId, role: "owner" } } } });
    workspaceId = workspace.id;
    for (let i = 0; i < 2; i++) {
      const project = await authDb.project.create({ data: { workspaceId, name: `Quota project ${i}`, members: { create: { userId, role: "owner" } } } });
      scopes.push({ userId, workspaceId, projectId: project.id, role: "owner" });
    }
    setEntitlementsResolver(() => ({ ...defaultEntitlements(), agentsMax: 1 }));
  });
  afterAll(async () => {
    setEntitlementsResolver();
    if (workspaceId) await authDb.workspace.delete({ where: { id: workspaceId } });
    if (userId) await authDb.user.delete({ where: { id: userId } });
    await closeDatabase();
  });
  it("permits only one of concurrent creates in different projects", async () => {
    const results = await Promise.allSettled(scopes.map((scope) => scoped(workspaceId, scope.projectId, (tx) => createAgent(tx, scope, { config }))));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refusal = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(["AGENT_ENTITLEMENT", "ENTITLEMENT_LIMIT_BUSY"]).toContain(refusal.reason.code);
    const counts = await Promise.all(scopes.map((s) => scoped(workspaceId, s.projectId, (tx) => tx.entity.count({ where: { kind: "agent_definitions" } }))));
    expect(counts.reduce((sum, n) => sum + n, 0)).toBe(1);
  });
  it("counts pre-existing agents in another project on subsequent requests", async () => {
    for (const scope of scopes)
      await expect(scoped(workspaceId, scope.projectId, (tx) => createAgent(tx, scope, { config }))).rejects.toMatchObject({ code: "AGENT_ENTITLEMENT" });
  });
});
