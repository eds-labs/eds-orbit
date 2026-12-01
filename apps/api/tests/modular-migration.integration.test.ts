import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { authDb, scoped, closeDatabase } from "../../../packages/db/src/index.ts";
import { effectiveRole } from "../src/platform/tenancy/module-roles.ts";
const enabled = Boolean(process.env.TEST_MIGRATION_DATABASE_URL);
describe.skipIf(!enabled)("modular activation/role snapshot migration", () => {
  afterAll(closeDatabase);
  it("preserves explicit target decisions, copies denies, and is idempotent without deleting source rows", async () => {
    const userId = randomUUID();
    const workspaceId = randomUUID();
    const projectId = randomUUID();
    await authDb.user.create({ data: { id: userId, name: "Synthetic migration member", email: `${userId}@example.invalid`, emailVerified: true } });
    await authDb.workspace.create({ data: { id: workspaceId, name: "Synthetic migration organization", members: { create: { userId, role: "owner" } } } });
    await authDb.project.create({ data: { id: projectId, workspaceId, name: "Legacy modular migration" } });
    await authDb.projectMember.create({ data: { workspaceId, projectId, userId, role: "editor" } });
    const client = new Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL });
    try {
      await scoped(workspaceId, projectId, async tx => {
        await tx.projectModule.createMany({ data: ["finance", "work", "sales"].map(moduleId => ({ workspaceId, projectId, moduleId, enabled: moduleId !== "sales", moduleVersion: "1.0.0" })) });
      });
      await authDb.projectMemberModuleRole.createMany({ data: [
        { workspaceId, projectId, userId, moduleId: "work", role: "none" },
        { workspaceId, projectId, userId, moduleId: "hr", role: "viewer" },
        { workspaceId, projectId, userId, moduleId: "finance", role: "viewer" },
      ] });
      const sql = readFileSync("packages/db/prisma/migrations/202612010001_modular_platform/migration.sql", "utf8");
      const inserts = [...sql.matchAll(/INSERT INTO "(?:ProjectModule|ProjectMemberModuleRole)"[\s\S]*?DO NOTHING;/g)].map(match => match[0]);
      expect(inserts).toHaveLength(2);
      await client.connect();
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id',$1,true),set_config('app.project_id',$2,true)", [workspaceId, projectId]);
      for (let replay = 0; replay < 2; replay++) for (const statement of inserts) await client.query(statement);
      const activations = (await client.query('SELECT "moduleId",enabled FROM "ProjectModule" WHERE "projectId"=$1', [projectId])).rows;
      expect(activations).toHaveLength(12);
      expect(activations.find(row => row.moduleId === "sales").enabled).toBe(false);
      expect(activations.find(row => row.moduleId === "quality").enabled).toBe(true);
      const roles = (await client.query('SELECT "moduleId",role FROM "ProjectMemberModuleRole" WHERE "projectId"=$1', [projectId])).rows;
      expect(roles.find(row => row.moduleId === "assets").role).toBe("none");
      expect(roles.find(row => row.moduleId === "hr").role).toBe("viewer");
      expect(roles.find(row => row.moduleId === "crm").role).toBe("viewer");
      expect(roles.find(row => row.moduleId === "work").role).toBe("none");
      // Removing one migrated target override restores project inheritance only.
      await client.query('DELETE FROM "ProjectMemberModuleRole" WHERE "projectId"=$1 AND "moduleId"=$2', [projectId, "assets"]);
      const remaining = (await client.query('SELECT "moduleId",role FROM "ProjectMemberModuleRole" WHERE "projectId"=$1', [projectId])).rows;
      const member = { workspaceId, projectId, userId, role: "editor" as const, moduleRoles: Object.fromEntries(remaining.map(row => [row.moduleId, row.role])) };
      expect(effectiveRole(member, "assets")).toBe("editor");
      expect(effectiveRole(member, "work")).toBe("none");
      await client.query("ROLLBACK");
    } finally {
      await client.end();
      await authDb.workspace.delete({ where: { id: workspaceId } });
      await authDb.user.delete({ where: { id: userId } });
    }
  });
});
