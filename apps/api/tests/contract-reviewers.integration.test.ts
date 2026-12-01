import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { contractReviewers } from "../src/modules/contracts/reviewers.ts";

const enabled = Boolean(process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL);
describe.skipIf(!enabled)("independent Contracts reader and reminder eligibility", () => {
  const userIds = [randomUUID(), randomUUID(), randomUUID()];
  let scope: Scope;
  beforeAll(async () => {
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    for (const id of userIds) await authDb.user.create({ data: { id, email: `${id}@example.invalid`, name: "Contracts role regression" } });
    const workspace = await authDb.workspace.create({ data: { name: "Independent Contracts roles", members: { create: userIds.map((userId, index) => ({ userId, role: index === 0 ? "owner" : "viewer" })) } } });
    const project = await authDb.project.create({ data: { workspaceId: workspace.id, name: "Contracts roles", members: { create: [
      { userId: userIds[1]!, role: "viewer" }, { userId: userIds[2]!, role: "editor" },
    ] } } });
    scope = { workspaceId: workspace.id, projectId: project.id, userId: userIds[0]!, role: "owner" };
    await authDb.projectMemberModuleRole.createMany({ data: [
      { workspaceId: workspace.id, projectId: project.id, userId: userIds[1]!, moduleId: "finance", role: "editor", changedBy: userIds[0]! },
      { workspaceId: workspace.id, projectId: project.id, userId: userIds[2]!, moduleId: "finance", role: "none", changedBy: userIds[0]! },
    ] });
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (scope) await authDb.workspace.delete({ where: { id: scope.workspaceId } });
    await authDb.user.deleteMany({ where: { id: { in: userIds } } });
    await closeDatabase();
  });
  it("does not give a project viewer Contracts reader/reminder eligibility through Finance editor", async () => {
    expect(await contractReviewers(scope)).not.toContain(userIds[1]);
  });
  it("does not remove an ordinary Contracts editor because Finance is explicitly denied", async () => {
    expect(await contractReviewers(scope)).toEqual(expect.arrayContaining([userIds[0], userIds[2]]));
  });
  it("uses explicit Contracts overrides before the project role in both directions", async () => {
    await authDb.projectMemberModuleRole.createMany({ data: [
      { workspaceId: scope.workspaceId, projectId: scope.projectId, userId: userIds[1]!, moduleId: "contracts", role: "editor", changedBy: userIds[0]! },
      { workspaceId: scope.workspaceId, projectId: scope.projectId, userId: userIds[2]!, moduleId: "contracts", role: "none", changedBy: userIds[0]! },
    ] });
    expect((await contractReviewers(scope)).sort()).toEqual([userIds[0], userIds[1]].sort());
  });
});
