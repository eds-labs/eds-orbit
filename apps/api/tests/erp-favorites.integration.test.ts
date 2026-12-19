import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  authDb,
  closeDatabase,
  scoped,
} from "../../../packages/db/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import { userScoped } from "../src/platform/tenancy/scope.ts";

const articles = "articles";
const categories = "article-categories";
const purchasing = "purchase-orders";
const listId = "erp.favorites";

type Snapshot = {
  revision: number;
  updatedAt: string | null;
  availableTargetIds: string[];
  items: Array<{
    id: string;
    targetId: string;
    label: string | null;
    available: boolean;
  }>;
};
type Person = "owner" | "member";
type Account = { id: string; email: string; password: string; cookie: string };
const empty = { revision: 0, updatedAt: null, items: [] };

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "personal ERP favorites API",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let projectId: string;
    let siblingId: string;
    let foreignId: string;
    const workspaces: string[] = [];
    const users = new Map<Person, Account>();

    async function signIn(account: Account) {
      const reply = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email: account.email, password: account.password },
      });
      expect(reply.statusCode, reply.body).toBe(200);
      const cookies = reply.headers["set-cookie"];
      account.cookie = (Array.isArray(cookies) ? cookies : [cookies])
        .map((cookie) => cookie!.split(";")[0])
        .join("; ");
    }

    const request = (
      person: Person | "anonymous",
      body?: object,
      project = projectId,
    ) =>
      app.inject({
        method: body ? "PATCH" : "GET",
        url: `/api/projects/${project}/erp-favorites`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: person === "anonymous" ? "" : users.get(person)!.cookie,
        },
        ...(body && { payload: body }),
      });

    async function ok(requested: ReturnType<typeof request>) {
      const reply = await requested;
      expect(reply.statusCode, reply.body).toBe(200);
      return reply.json<Snapshot>();
    }

    const add = (targetId: string, revision: number) => ({
      action: "add",
      targetId,
      revision,
    });

    async function enableInventory(project: string, enabled: boolean) {
      await scoped(workspaceId, project, (tx) =>
        tx.projectModule.upsert({
          where: {
            workspaceId_projectId_moduleId: {
              workspaceId,
              projectId: project,
              moduleId: "inventory",
            },
          },
          create: {
            workspaceId,
            projectId: project,
            moduleId: "inventory",
            moduleVersion: "1.0.0",
            enabled,
          },
          update: { enabled },
        }),
      );
    }

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_PURCHASING: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      const auth = makeAuth();
      for (const person of ["owner", "member"] as const) {
        const email = `${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await auth.api.signUpEmail({
          body: { email, password, name: person },
        });
        const account = { id: user.id, email, password, cookie: "" };
        await signIn(account);
        users.set(person, account);
      }
      const owner = users.get("owner")!.id;
      const member = users.get("member")!.id;
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic ERP favorites",
          members: {
            create: [
              { userId: owner, role: "owner" },
              { userId: member, role: "viewer" },
            ],
          },
        },
      });
      workspaceId = workspace.id;
      workspaces.push(workspaceId);
      const foreign = await authDb.workspace.create({
        data: {
          name: "Separate ERP organization",
          members: { create: { userId: owner, role: "owner" } },
        },
      });
      workspaces.push(foreign.id);
      foreignId = (
        await authDb.project.create({
          data: { workspaceId: foreign.id, name: "Other organization project" },
        })
      ).id;
    });

    beforeEach(async () => {
      const member = users.get("member")!.id;
      const first = await authDb.project.create({
        data: {
          workspaceId,
          name: "Primary ERP project",
          members: { create: { userId: member, role: "editor" } },
        },
      });
      const sibling = await authDb.project.create({
        data: {
          workspaceId,
          name: "Separate ERP project",
          members: { create: { userId: member, role: "editor" } },
        },
      });
      projectId = first.id;
      siblingId = sibling.id;
      await enableInventory(projectId, true);
      await enableInventory(siblingId, true);
    });

    afterAll(async () => {
      await app?.close();
      await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
      await authDb.user.deleteMany({
        where: { id: { in: [...users.values()].map(({ id }) => id) } },
      });
      await closeDatabase();
    });

    it("persists one copy across concurrent adds, updates order and label, and reloads in a new session", async () => {
      const response = await request("owner");
      expect(response.headers["cache-control"]).toMatch(/\bno-store\b/);
      expect(response.json()).toMatchObject(empty);
      expect(response.json<Snapshot>().availableTargetIds).toEqual(
        expect.arrayContaining([articles, categories, "units", "general-settings"]),
      );
      const [first, replayed] = await Promise.all([
        ok(request("owner", add(articles, 0))),
        ok(request("owner", add(articles, 0))),
      ]);
      expect(first).toEqual(replayed);
      expect(first).toMatchObject({
        revision: 1,
        updatedAt: expect.any(String),
        items: [{ targetId: articles, label: null, available: true }],
      });
      expect(first.items).toHaveLength(1);
      const article = first.items[0]!;
      const second = await ok(request("owner", add(categories, 1)));
      const category = second.items[1]!;
      const renamed = await ok(
        request("owner", {
          action: "rename",
          revision: 2,
          id: article.id,
          label: "  Meine Artikel  ",
        }),
      );
      expect(renamed.items[0]).toMatchObject({
        id: article.id,
        label: "Meine Artikel",
      });
      const reordered = await ok(
        request("owner", {
          action: "reorder",
          revision: 3,
          ids: [category.id, article.id],
        }),
      );
      expect(reordered.items.map(({ id }) => id)).toEqual([
        category.id,
        article.id,
      ]);

      const account = users.get("owner")!;
      const oldSession = account.cookie;
      await signIn(account);
      expect(account.cookie).not.toBe(oldSession);
      expect(await ok(request("owner"))).toEqual(reordered);
      expect(
        (
          await ok(
            request("owner", {
              action: "remove",
              revision: 4,
              id: category.id,
            }),
          )
        ).items,
      ).toEqual([renamed.items[0]]);
    });

    it("isolates authenticated users, projects and organizations, including direct writes and sort IDs", async () => {
      const own = await ok(request("owner", add(articles, 0)));
      const foreignFavorite = own.items[0]!;
      expect((await request("anonymous")).statusCode).toBe(401);
      expect((await request("member", undefined, foreignId)).statusCode).toBe(
        404,
      );
      expect(
        (await request("member", add(articles, 0), foreignId)).statusCode,
      ).toBe(404);
      expect(await ok(request("owner", undefined, foreignId))).toEqual({
        ...empty,
        availableTargetIds: [],
      });
      const ownerId = users.get("owner")!.id;
      const personal = await authDb.project.create({
        data: {
          workspaceId,
          name: "Synthetic personal space",
          kind: "personal",
          personalUserId: ownerId,
          members: { create: { userId: ownerId, role: "owner" } },
        },
      });
      expect((await request("owner", undefined, personal.id)).statusCode).toBe(
        404,
      );
      expect(
        (await request("owner", add(articles, 0), personal.id)).statusCode,
      ).toBe(404);
      expect(await ok(request("owner", undefined, siblingId))).toMatchObject(
        empty,
      );
      expect(await ok(request("member"))).toMatchObject(empty);

      const other = await ok(request("member", add(articles, 0)));
      expect(other.items[0]!.id).not.toBe(foreignFavorite.id);
      const sameOwnerElsewhere = await ok(
        request("owner", add(categories, 0), siblingId),
      );
      for (const change of [
        { action: "remove", id: foreignFavorite.id },
        { action: "rename", id: foreignFavorite.id, label: "Not mine" },
        { action: "reorder", ids: [foreignFavorite.id] },
      ]) {
        expect(
          (await request("member", { revision: 1, ...change })).statusCode,
        ).toBe(404);
        const separate = await request(
          "owner",
          { revision: sameOwnerElsewhere.revision, ...change },
          siblingId,
        );
        expect(separate.statusCode).toBe(404);
      }
      expect(await ok(request("owner"))).toEqual(own);
      expect(await ok(request("member"))).toEqual(other);

      const count = (userId: string, project: string) =>
        userScoped(
          { workspaceId, projectId: project, userId, role: "editor" },
          (tx) =>
            tx.projectListPreference.findMany({
              where: { listId },
              select: { userId: true },
            }),
        );
      expect(await count(users.get("member")!.id, projectId)).toEqual([
        { userId: users.get("member")!.id },
      ]);
      expect(await count(users.get("member")!.id, siblingId)).toEqual([]);
      expect(
        await scoped(workspaceId, projectId, (tx) =>
          tx.projectListPreference.count({ where: { listId } }),
        ),
      ).toBe(0);
    });

    it("rejects stale, invalid and concurrent revisions without losing a saved entry", async () => {
      const before = await ok(request("owner", undefined, siblingId));
      const concurrent = await Promise.all([
        request("owner", add(articles, before.revision), siblingId),
        request("owner", add(categories, before.revision), siblingId),
      ]);
      expect(concurrent.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      expect(
        concurrent.find((r) => r.statusCode === 409)!.json().error.code,
      ).toBe("ERP_FAVORITES_CONFLICT");
      const winner = await ok(request("owner", undefined, siblingId));
      expect(winner.items).toHaveLength(1);
      const [favorite] = winner.items;
      const other = favorite!.targetId === articles ? categories : articles;
      const saved = await ok(
        request("owner", add(other, winner.revision), siblingId),
      );
      const revision = saved.revision;
      for (const [body, status] of [
        [{ ...add(articles, revision), userId: users.get("member")!.id }, 400],
        [{ ...add(articles, revision), route: "https://example.invalid" }, 400],
        [{ ...add(articles, revision), filters: { since: "today" } }, 400],
        [add("/p/example/inventory/articles", revision), 400],
        [add("unknown-registry-item", revision), 404],
        [add("general-settings", revision), 404],
        [
          { action: "reorder", revision, ids: [favorite!.id, favorite!.id] },
          400,
        ],
        [{ action: "reorder", revision, ids: [] }, 400],
        [{ action: "remove", revision: revision - 1, id: favorite!.id }, 409],
      ] as const) {
        expect((await request("owner", body, siblingId)).statusCode).toBe(
          status,
        );
      }
      expect(await ok(request("owner", undefined, siblingId))).toEqual(saved);
    });

    it("hides destinations after module or member access changes and permits managing unavailable favorites", async () => {
      const member = users.get("member")!.id;
      const before = await ok(request("member", add(articles, 0)));
      const article = before.items[0]!;
      const offline = await ok(request("owner", add(articles, 0), siblingId));
      await enableInventory(siblingId, false);

      const disabled = await ok(request("owner", undefined, siblingId));
      expect(disabled.availableTargetIds).not.toContain(articles);
      expect(disabled.availableTargetIds).not.toContain("units");
      expect(disabled.availableTargetIds).not.toContain("general-settings");
      expect(disabled.items).toEqual(
        offline.items.map((entry) => ({ ...entry, available: false })),
      );
      expect(
        (await request("owner", add(articles, offline.revision), siblingId))
          .statusCode,
      ).toBe(403);
      await enableInventory(siblingId, true);
      expect(await ok(request("owner", undefined, siblingId))).toEqual(offline);

      // Purchasing is installed and explicitly enabled, but internal
      // compatibility does not grant this independent module a license.
      await authDb.organizationModule.create({
        data: { workspaceId, moduleId: "purchasing", enabled: true },
      });
      await scoped(workspaceId, projectId, (tx) =>
        tx.projectModule.create({
          data: {
            workspaceId,
            projectId,
            moduleId: "purchasing",
            moduleVersion: "1.0.0",
            enabled: true,
          },
        }),
      );
      const unlicensed = await ok(request("owner"));
      expect(unlicensed.availableTargetIds).not.toContain(purchasing);
      expect(
        (await request("owner", add(purchasing, unlicensed.revision)))
          .statusCode,
      ).toBe(403);

      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId,
          projectId,
          userId: member,
          moduleId: "inventory",
          role: "viewer",
        },
      });
      const restricted = await ok(request("member"));
      expect(restricted.availableTargetIds).not.toContain(articles);
      expect(restricted.items[0]).toEqual({ ...article, available: false });
      expect(
        (await request("member", add(categories, restricted.revision)))
          .statusCode,
      ).toBe(403);
      expect(
        (await request("member", add(purchasing, restricted.revision)))
          .statusCode,
      ).toBe(403);

      const renamed = await ok(
        request("member", {
          action: "rename",
          id: article.id,
          label: "Weiterhin privat",
          revision: restricted.revision,
        }),
      );
      expect(renamed.items[0]).toMatchObject({
        label: "Weiterhin privat",
        available: false,
      });
      const removed = await ok(
        request("member", {
          action: "remove",
          id: article.id,
          revision: renamed.revision,
        }),
      );
      expect(removed.items).toEqual([]);
    });

    it("returns an obsolete reference as unavailable and can reorder and remove it", async () => {
      const { id: userId } = users.get("owner")!;
      const current = await ok(request("owner", add(articles, 0)));
      const removedTarget = {
        id: randomUUID(),
        targetId: "obsolete-target",
        label: null,
      };
      await userScoped(
        { workspaceId, projectId, userId, role: "owner" },
        (tx) =>
          tx.projectListPreference.update({
            where: { projectId_userId_listId: { projectId, userId, listId } },
            data: {
              preferences: {
                revision: current.revision + 1,
                updatedAt: new Date().toISOString(),
                items: [
                  ...current.items.map(({ id, targetId, label }) => ({
                    id,
                    targetId,
                    label,
                  })),
                  removedTarget,
                ],
              },
            },
          }),
      );
      const stale = await ok(request("owner"));
      expect(stale.availableTargetIds).not.toContain(removedTarget.targetId);
      expect(stale.items.at(-1)).toEqual({
        ...removedTarget,
        available: false,
      });
      const reordered = await ok(
        request("owner", {
          action: "reorder",
          ids: [removedTarget.id, ...current.items.map(({ id }) => id)],
          revision: stale.revision,
        }),
      );
      expect(reordered.items[0]!.id).toBe(removedTarget.id);
      const removed = await ok(
        request("owner", {
          action: "remove",
          id: removedTarget.id,
          revision: reordered.revision,
        }),
      );
      expect(removed.items).toEqual(current.items);
    });
  },
);
