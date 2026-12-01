import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import { setProjectMember } from "../src/platform/administration/memberships.ts";
import { acceptInvitation, createInvitation } from "../src/platform/administration/invitations.ts";
import { defaultEntitlements, setEntitlementsResolver } from "../src/platform/entitlements/entitlements.ts";

const enabled = Boolean(process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL);
describe.skipIf(!enabled)("organization membership licensing admission", () => {
  let workspaceId: string, projectId: string;
  let users: Array<{ id: string; email: string }> = [];
  let maximum = 2;
  beforeEach(async () => {
    maximum = 2;
    users = await Promise.all([0, 1, 2].map((i) => authDb.user.create({ data: { id: randomUUID(), email: `${randomUUID()}@example.invalid`, name: `Seat ${i}` } })));
    workspaceId = (await authDb.workspace.create({ data: { name: "Seat test", members: { create: { userId: users[0]!.id, role: "owner" } } } })).id;
    projectId = (await authDb.project.create({ data: { workspaceId, name: "Seats", members: { create: { userId: users[0]!.id, role: "owner" } } } })).id;
    setEntitlementsResolver(() => ({ ...defaultEntitlements(), limits: { membersMax: maximum } }));
  });
  afterEach(async () => {
    setEntitlementsResolver();
    if (workspaceId) await authDb.workspace.delete({ where: { id: workspaceId } });
    await authDb.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  });
  afterAll(closeDatabase);
  const actor = () => ({ userId: users[0]!.id, kind: "org_owner" as const });
  const add = (userId: string) => setProjectMember(actor(), { workspaceId, projectId, userId }, { role: "viewer" });
  async function invitation(user: { id: string; email: string }) {
    const token = randomUUID() + randomUUID();
    const row = await authDb.invitation.create({ data: { tokenHash: createHash("sha256").update(token).digest("hex"), email: user.email, workspaceId, workspaceRole: "viewer", invitedBy: users[0]!.id, expiresAt: new Date(Date.now() + 3600000) } });
    return { token, row };
  }
  it("serializes concurrent admissions and permits exactly the remaining seat", async () => {
    const results = await Promise.allSettled(users.slice(1).map((u) => add(u.id)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.code).toBe("ORGANIZATION_MEMBER_LIMIT");
    expect(await authDb.workspaceMember.count({ where: { workspaceId } })).toBe(2);
  });
  it("counts banned members and permits existing members without another seat", async () => {
    await add(users[1]!.id);
    await authDb.user.update({ where: { id: users[1]!.id }, data: { banned: true } });
    await expect(add(users[2]!.id)).rejects.toMatchObject({ code: "ORGANIZATION_MEMBER_LIMIT" });
    await authDb.user.update({ where: { id: users[1]!.id }, data: { banned: false } });
    await expect(add(users[1]!.id)).resolves.toBeDefined();
  });
  it("rolls back invitation consumption when full and allows the same token after renewal", async () => {
    maximum = 1;
    const pending = await invitation(users[1]!);
    await expect(acceptInvitation(pending.token, users[1]!.id)).rejects.toMatchObject({ code: "ORGANIZATION_MEMBER_LIMIT" });
    expect((await authDb.invitation.findUniqueOrThrow({ where: { id: pending.row.id } })).acceptedAt).toBeNull();
    maximum = 2;
    await expect(acceptInvitation(pending.token, users[1]!.id)).resolves.toEqual({ workspaceId });
  });
  it("cannot bypass admission using administrator direct invitation grants", async () => {
    maximum = 1;
    await expect(createInvitation({ ...actor(), kind: "admin" }, workspaceId, { email: users[1]!.email, role: "member", projects: [] })).rejects.toMatchObject({ code: "ORGANIZATION_MEMBER_LIMIT" });
  });
  it("missing commercial member entitlement does not evict existing users but denies admission", async () => {
    setEntitlementsResolver(() => ({ ...defaultEntitlements(), limits: {} }));
    await expect(add(users[1]!.id)).rejects.toMatchObject({ code: "ORGANIZATION_MEMBER_LIMIT" });
    await expect(add(users[0]!.id)).resolves.toBeDefined();
    expect(await authDb.workspaceMember.count({ where: { workspaceId } })).toBe(1);
  });
});
