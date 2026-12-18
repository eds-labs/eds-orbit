import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  authDb,
  db,
  scoped,
  type DbTx,
} from "../../../packages/db/src/index.ts";

interface Project {
  workspaceId: string;
  projectId: string;
  partnerId: string;
}

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08-UX.19 Sales order draft reference schema",
  () => {
    let workspaceId: string;
    let first: Project;
    let sibling: Project;

    beforeAll(async () => {
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic draft reference workspace",
          projects: { create: [{ name: "A" }, { name: "B" }] },
        },
        include: { projects: true },
      });
      workspaceId = workspace.id;
      const projects: Project[] = [];
      for (const { id: projectId } of workspace.projects) {
        const partnerId = randomUUID();
        await scoped(workspaceId, projectId, (tx) =>
          tx.financeCounterparty.create({
            data: {
              workspaceId,
              projectId,
              id: partnerId,
              name: "Synthetic customer",
              normalizedName: "synthetic customer",
              roles: ["customer"],
            },
          }),
        );
        projects.push({ workspaceId, projectId, partnerId });
      }
      [first, sibling] = projects as [Project, Project];
    });

    afterAll(async () => {
      if (workspaceId) {
        await authDb.workspace.delete({ where: { id: workspaceId } });
      }
    });

    function insertLegacyDraft(
      tx: DbTx,
      project: Project,
      id: string,
      requestId: string,
      createdAt = new Date("2026-12-31T18:59:59-05:00"),
    ) {
      return tx.$executeRaw`
        INSERT INTO "FinanceSaleOrder" (
          id, "workspaceId", "projectId", "createdAt", "externalKey", status,
          "draftPartnerId", "draftRequestId", "draftRequestHash", "draftSnapshot"
        )
        VALUES (
          ${id}::uuid, ${project.workspaceId}::uuid, ${project.projectId}::uuid,
          ${createdAt}, ${"DRAFT-" + id}, 'draft', ${project.partnerId}::uuid,
          ${requestId}::uuid, ${"a".repeat(64)}, '{}'::jsonb
        )
        ON CONFLICT ("projectId", "draftRequestId") DO NOTHING
      `;
    }

    it("allocates successful legacy inserts and rolls back an unused reference", async () => {
      const savedId = randomUUID();
      const requestId = randomUUID();
      await scoped(workspaceId, first.projectId, async (tx) => {
        expect(await insertLegacyDraft(tx, first, savedId, requestId)).toBe(1);
        expect(
          await insertLegacyDraft(tx, first, randomUUID(), requestId),
        ).toBe(0);
        const row = await tx.financeSaleOrder.findUniqueOrThrow({
          where: { id: savedId },
        });
        expect(row).toMatchObject({
          draftReference: "ENT-2026-000001",
          externalKey: "DRAFT-" + savedId,
        });
      });

      const failedId = randomUUID();
      await expect(
        scoped(workspaceId, first.projectId, async (tx) => {
          expect(
            await insertLegacyDraft(tx, first, failedId, randomUUID()),
          ).toBe(1);
          const row = await tx.financeSaleOrder.findUniqueOrThrow({
            where: { id: failedId },
          });
          expect(row.draftReference).toBe("ENT-2026-000002");
          throw new Error("Intentional draft reference rollback");
        }),
      ).rejects.toThrow("Intentional draft reference rollback");

      await scoped(workspaceId, first.projectId, async (tx) => {
        expect(
          await tx.financeSaleOrder.findUnique({ where: { id: failedId } }),
        ).toBeNull();
        const retryId = randomUUID();
        expect(await insertLegacyDraft(tx, first, retryId, randomUUID())).toBe(
          1,
        );
        const row = await tx.financeSaleOrder.findUniqueOrThrow({
          where: { id: retryId },
        });
        expect(row.draftReference).toBe("ENT-2026-000002");
      });

      await expect(
        scoped(workspaceId, first.projectId, (tx) =>
          tx.financeSaleOrder.update({
            where: { id: savedId },
            data: { draftReference: "ENT-2026-999999" },
          }),
        ),
      ).rejects.toThrow("Sales order draft reference is immutable");
    });

    it("allocates independent yearly counters under database-level concurrency", async () => {
      const createdAt = new Date("2026-12-31T19:00:00-05:00");

      async function insert(project: Project) {
        // Use the real app role and scope, with concurrent database transactions.
        return db.$transaction(async (tx) => {
          await tx.$executeRaw`
            SELECT set_config('app.workspace_id', ${workspaceId}, true),
                   set_config('app.project_id', ${project.projectId}, true)
          `;
          const id = randomUUID();
          expect(
            await insertLegacyDraft(tx, project, id, randomUUID(), createdAt),
          ).toBe(1);
          const order = await tx.financeSaleOrder.findUniqueOrThrow({
            where: { id },
          });
          return order.draftReference;
        });
      }

      const [a, b, otherProject] = await Promise.all([
        insert(first),
        insert(first),
        insert(sibling),
      ]);
      expect([a, b].sort()).toEqual(["ENT-2027-000001", "ENT-2027-000002"]);
      expect(otherProject).toBe("ENT-2027-000001");
    });
  },
);
