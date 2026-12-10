import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { quickArticleStudioView as view } from "../../../packages/studio/src/inventory-quick.ts";
import { walkStudioNodes } from "../../../packages/studio/src/layout.ts";
import {
  type StudioPersonalFormBase,
  resolveStudioPersonalForm,
  updateStudioPersonalForm,
} from "../src/platform/studio/profile-personal.ts";
import { userScoped } from "../src/platform/tenancy/scope.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Orbit Studio private form variants",
  () => {
    const users: string[] = [];
    let workspaceId: string;
    let projectId: string;
    let secondProjectId: string;
    const profileId = randomUUID();
    const policy = {
      personalForm: true,
      fieldOrder: true,
      optionalVisibility: true,
      tabOrder: true,
      customGroups: true,
      lockedNodeIds: [],
    };

    beforeAll(async () => {
      for (let index = 0; index < 2; index++) {
        const { id } = await authDb.user.create({
          data: {
            id: randomUUID(),
            email: `studio-personal-${randomUUID()}@example.invalid`,
            name: "Synthetic Studio user",
          },
        });
        users.push(id);
      }
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic Studio organization",
          members: {
            create: users.map((userId) => ({ userId, role: "viewer" })),
          },
        },
      });
      workspaceId = workspace.id;
      const makeProject = () =>
        authDb.project.create({
          data: {
            workspaceId,
            name: "Synthetic Studio project",
            members: {
              create: users.map((userId) => ({ userId, role: "viewer" })),
            },
          },
        });
      projectId = (await makeProject()).id;
      secondProjectId = (await makeProject()).id;
    });

    afterAll(async () => {
      if (workspaceId)
        await authDb.workspace.delete({ where: { id: workspaceId } });
      await authDb.user.deleteMany({ where: { id: { in: users } } });
    });

    function scope(index = 0, project = projectId): Scope {
      return {
        workspaceId,
        projectId: project,
        userId: users[index],
        role: "viewer",
      };
    }

    function base(
      overrides: Partial<StudioPersonalFormBase> = {},
    ): StudioPersonalFormBase {
      return {
        layout: structuredClone(view.standardLayout),
        profileId,
        profileRevision: 1,
        layoutId: null,
        layoutRevision: null,
        policy,
        ...overrides,
      };
    }

    function read(current = base(), subject = scope()) {
      return userScoped(subject, (tx) =>
        resolveStudioPersonalForm(tx, subject, view, current),
      );
    }

    async function save(current = base()) {
      const initial = await read(current);
      const layout = structuredClone(current.layout);
      const name = [...walkStudioNodes(layout.nodes)].find(
        ({ node }) => node.id === "field-name",
      )!.node;
      name.span = 12;
      const input = {
        expectedRevision: initial.revision,
        baseToken: initial.baseToken,
        layout,
      };
      const subject = scope();
      const saved = await userScoped(subject, (tx) =>
        updateStudioPersonalForm(tx, subject, view, current, input),
      );
      return { saved, input, subject };
    }

    it("keeps revisions private to the user, project and profile and separates them from shared layouts", async () => {
      const current = base();
      const { saved, input, subject } = await save(current);
      expect(saved).toMatchObject({ status: "applied", revision: 1 });
      expect(await read(current)).toMatchObject({
        layout: input.layout,
        status: "applied",
      });
      expect(await read(current, scope(1))).toMatchObject({
        status: "none",
        revision: 0,
      });
      expect(await read(current, scope(0, secondProjectId))).toMatchObject({
        status: "none",
      });
      expect(await read(base({ profileId: randomUUID() }))).toMatchObject({
        status: "none",
      });
      const shared = await userScoped(subject, (tx) =>
        tx.studioLayout.count({
          where: { workspaceId, projectId },
        }),
      );
      expect(shared).toBe(0);
      await expect(
        userScoped(subject, (tx) =>
          updateStudioPersonalForm(tx, subject, view, current, input),
        ),
      ).rejects.toMatchObject({ code: "STUDIO_PERSONAL_REVISION_CONFLICT" });
    });

    it("reconciles a base update, blocks stale edits and retains a suspended variant", async () => {
      const current = base();
      const { saved, input, subject } = await save(current);
      const updated = base({
        profileRevision: 2,
        layoutId: randomUUID(),
        layoutRevision: 1,
      });
      const stock = [...walkStudioNodes(updated.layout.nodes)].find(
        ({ node }) => node.id === "stock",
      )!.node;
      if (stock.kind === "tab") stock.title = "Updated stock";
      const changed = await read(updated);
      expect(changed).toMatchObject({
        status: "rebased",
        revision: saved.revision,
      });
      expect(changed.layout).not.toEqual(input.layout);
      await expect(
        userScoped(subject, (tx) =>
          updateStudioPersonalForm(tx, subject, view, updated, {
            ...input,
            expectedRevision: saved.revision,
          }),
        ),
      ).rejects.toMatchObject({ code: "STUDIO_PERSONAL_BASE_CONFLICT" });
      const locked = await read(
        base({ policy: { ...policy, personalForm: false } }),
      );
      expect(locked).toMatchObject({ status: "locked", hasSaved: true });
      expect(locked.layout).toEqual(current.layout);
      expect(await read(current)).toMatchObject({
        status: "applied",
        revision: saved.revision,
      });
      const reset = await userScoped(subject, (tx) =>
        updateStudioPersonalForm(tx, subject, view, updated, {
          expectedRevision: changed.revision,
          baseToken: changed.baseToken,
        }),
      );
      expect(reset).toMatchObject({
        status: "none",
        hasSaved: false,
        layout: updated.layout,
        revision: saved.revision + 1,
      });
    });
  },
);
