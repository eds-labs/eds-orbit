import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";

type Person = "owner" | "editor" | "viewer";
type Article = {
  id: string;
  version: number;
  name: string;
  ean: string | null;
  positions: { id: string; location: string; onHand: number }[];
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Inventory article HTTP contract",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string,
      projectId: string,
      disabled: string,
      sibling: string,
      foreign: string;
    const users = new Map<Person, { id: string; cookie: string }>();
    const call = (
      method: "GET" | "POST" | "PATCH" | "PUT",
      path: string,
      payload?: object,
      who: Person = "owner",
      project = projectId,
    ) =>
      app.inject({
        method,
        url: `/api/projects/${project}/inventory${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: users.get(who)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    const result = async <T>(response: ReturnType<typeof call>): Promise<T> => {
      const reply = await response;
      expect(reply.statusCode, reply.body).toBe(200);
      return reply.json<T>();
    };
    const create = (
      sku: string,
      options: { name?: string; ean?: string; location?: string } = {},
    ) =>
      result<Article>(
        call("POST", "/articles", {
          sku,
          name: "Synthetic valve",
          unit: "piece",
          ...options,
        }),
      );
    const category = (name: string, parentId: string | null = null) =>
      result<{ id: string }>(
        call("POST", "/categories", { name, parentId, sortOrder: 20 }),
      );

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_FINANCE: "false",
        ORBIT_SALES: "false",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      for (const [index, person] of (
        ["owner", "editor", "viewer"] as const
      ).entries()) {
        const email = `inventory-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic Inventory ${person}` },
        });
        const res = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.35.${index + 10}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(res.statusCode, res.body).toBe(200);
        const set = res.headers["set-cookie"];
        users.set(person, {
          id: user.id,
          cookie: (Array.isArray(set) ? set : [set])
            .map((line) => line!.split(";")[0])
            .join("; "),
        });
      }
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic Inventory organization",
          members: {
            create: [...users].map(([person, user]) => ({
              userId: user.id,
              role: person === "owner" ? "owner" : "viewer",
            })),
          },
        },
      });
      workspaceId = workspace.id;
      const project = async (name: string, enabled: boolean) => {
        const { id } = await authDb.project.create({
          data: { workspaceId, name },
        });
        for (const person of ["editor", "viewer"] as const)
          await authDb.projectMember.create({
            data: {
              workspaceId,
              projectId: id,
              userId: users.get(person)!.id,
              role: person,
            },
          });
        await scoped(workspaceId, id, (tx) =>
          tx.projectModule.create({
            data: {
              workspaceId,
              projectId: id,
              moduleId: "inventory",
              moduleVersion: "1.0.0",
              enabled,
            },
          }),
        );
        return id;
      };
      projectId = await project("Inventory pilot", true);
      sibling = await project("Separate Inventory", true);
      disabled = await project("Disabled Inventory", false);
      const outsider = await authDb.workspace.create({
        data: { name: "Separate synthetic tenant" },
      });
      foreign = (
        await authDb.project.create({
          data: { workspaceId: outsider.id, name: "Foreign Inventory" },
        })
      ).id;
    });

    afterAll(async () => {
      await app?.close();
    });

    it("persists identity and a leading-zero GTIN and applies a versioned partial patch", async () => {
      const article = await create("IDENTITY-100", { ean: "0123456789012" });
      expect(article.positions).toEqual([]);
      const query = await result<{ items: Article[]; total: number }>(
        call("GET", "/articles?q=0123456789012"),
      );
      expect(query).toMatchObject({
        total: 1,
        items: [
          {
            id: article.id,
            onHand: 0,
            reserved: 0,
            available: 0,
            ean: "0123456789012",
          },
        ],
      });
      const updated = await result<Article>(
        call("PATCH", `/articles/${article.id}`, {
          version: article.version,
          name: "Calibrated valve",
        }),
      );
      expect(updated).toMatchObject({
        name: "Calibrated valve",
        ean: "0123456789012",
        version: article.version + 1,
      });
      const stale = await call("PATCH", `/articles/${article.id}`, {
        version: article.version,
        name: "Stale name",
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toMatchObject({
        error: { code: "ARTICLE_VERSION_CONFLICT" },
      });
      const illegal = await call("PATCH", `/articles/${article.id}`, {
        version: updated.version,
        sku: "mutated",
      });
      expect(illegal.statusCode).toBe(400);
      const cleared = await result<Article>(
        call("PATCH", `/articles/${article.id}`, {
          version: updated.version,
          ean: "",
        }),
      );
      expect(cleared.ean).toBeNull();
      expect(await result(call("GET", `/articles/${article.id}`))).toEqual(
        cleared,
      );
    });

    it("filters search and locations before distinct recursive category counts and paging", async () => {
      const root = await category("Tools");
      const child = await category("Hand tools", root.id);
      const siblingCategory = await category("Power tools", root.id);
      const article = await create("FILTER-100", {
        name: "Distinct synthetic tool",
        location: "north",
      });
      const other = await create("FILTER-200", {
        name: "Distinct synthetic tool",
        location: "south",
      });
      await create("FILTER-300", { name: "Distinct synthetic tool" });
      await result(
        call("PATCH", `/articles/${article.id}`, {
          version: article.version,
          categoryIds: [child.id, siblingCategory.id],
        }),
      );
      await result(
        call("PATCH", `/articles/${other.id}`, {
          version: other.version,
          categoryIds: [child.id],
        }),
      );
      await result(
        call("POST", `/articles/${other.id}/positions`, { location: "west" }),
      );
      const cycle = await call("PATCH", `/categories/${root.id}`, {
        parentId: child.id,
      });
      expect(cycle.statusCode).toBe(409);
      const all = await result<{
        total: number;
        counts: unknown;
        categories: { id: string; count: number }[];
      }>(call("GET", `/articles?q=FILTER&category=${root.id}`));
      expect(all).toMatchObject({
        total: 2,
        counts: { all: 3, uncategorized: 1 },
      });
      expect(all.categories.find((row) => row.id === root.id)?.count).toBe(2);
      const location = await result(
        call("GET", `/articles?q=FILTER&location=north&category=${root.id}`),
      );
      expect(location).toMatchObject({
        total: 1,
        items: [{ id: article.id, onHand: 0 }],
        counts: { all: 1, uncategorized: 0 },
      });
      const direct = await result(
        call("GET", `/articles?q=FILTER&category=${root.id}&descendants=false`),
      );
      expect(direct).toMatchObject({ total: 0 });
      expect(
        await result(
          call("PATCH", `/categories/${siblingCategory.id}`, {
            name: "Renamed power tools",
            sortOrder: 5,
            parentId: child.id,
          }),
        ),
      ).toMatchObject({
        id: siblingCategory.id,
        name: "Renamed power tools",
        sortOrder: 5,
        parentId: child.id,
      });
    });

    it("sorts the authorized complete result with an ascending ID tie-break and null EANs last", async () => {
      const [a, b, low, empty] = await Promise.all([
        create("PAGING-A", { ean: "00123456" }),
        create("PAGING-B", { ean: "00123456" }),
        create("PAGING-C", { ean: "00001234" }),
        create("PAGING-D"),
      ]);
      const tied = [a.id, b.id].sort();
      for (const direction of ["asc", "desc"] as const) {
        const ids: string[] = [];
        for (const page of [1, 2]) {
          const response = await result<{ total: number; items: Article[] }>(
            call(
              "GET",
              `/articles?q=PAGING&sort=ean&direction=${direction}&pageSize=2&page=${page}`,
            ),
          );
          expect(response.total).toBe(4);
          ids.push(...response.items.map((row) => row.id));
        }
        expect(ids).toEqual(
          direction === "asc"
            ? [low.id, ...tied, empty.id]
            : [...tied, low.id, empty.id],
        );
      }
      expect((await call("GET", "/articles?sort=workspaceId")).statusCode).toBe(
        400,
      );
      expect((await call("GET", "/articles?pageSize=101")).statusCode).toBe(
        400,
      );
    });

    it("persists validated column settings per authenticated member and project", async () => {
      const columns = [
        "ean",
        "sku",
        "name",
        "unit",
        "onHand",
        "reserved",
        "available",
      ].map((id) => ({
        id,
        visible: id === "sku" || id === "ean",
        width: 140,
      }));
      const preference = { columns, sort: { id: "ean", direction: "desc" } };
      expect(
        await result(call("PUT", "/article-list-preference", { preference })),
      ).toEqual({ preference });
      expect(await result(call("GET", "/article-list-preference"))).toEqual({
        preference,
      });
      expect(
        await result(
          call("GET", "/article-list-preference", undefined, "editor"),
        ),
      ).toEqual({ preference: null });
      expect(
        await result(
          call("GET", "/article-list-preference", undefined, "owner", sibling),
        ),
      ).toEqual({ preference: null });
      expect(
        (
          await call("PUT", "/article-list-preference", {
            preference: {
              ...preference,
              columns: [{ id: "foreignColumn", visible: true, width: 100 }],
            },
          })
        ).statusCode,
      ).toBe(400);
      await scoped(workspaceId, projectId, async (tx) => {
        const ownerId = users.get("owner")!.id;
        await tx.$executeRaw`SELECT set_config('app.user_id', ${ownerId}, true)`;
        await tx.projectListPreference.update({
          where: {
            projectId_userId_listId: {
              projectId,
              userId: ownerId,
              listId: "inventory.articles",
            },
          },
          data: {
            preferences: {
              columns: [
                { id: "removed", visible: true, width: 140 },
                { id: "sku", visible: true, width: 175 },
                { id: "name", visible: true, width: -50 },
              ],
              sort: { id: "removed", direction: "desc" },
            },
          },
        });
      });
      expect(await result(call("GET", "/article-list-preference"))).toEqual({
        preference: {
          columns: [{ id: "sku", visible: true, width: 175 }],
          sort: { id: "sku", direction: "asc" },
        },
      });
      expect(
        await result(
          call("PUT", "/article-list-preference", { preference: null }),
        ),
      ).toEqual({ preference: null });
    });

    it("preserves the stock contract, confirms an exactly-once movement, and rejects changed retries", async () => {
      const data = {
        sku: "LEGACY-BOOKING",
        variant: "Legacy synthetic item",
        unit: "piece",
        location: "north",
      };
      const position = await result<{ id: string }>(
        call("POST", "/items", data),
      );
      expect(await result(call("POST", "/items", data))).toMatchObject({
        id: position.id,
      });
      const rows = await result<{ items: Article[] }>(
        call("GET", "/articles?q=LEGACY-BOOKING"),
      );
      const article = rows.items[0]!;
      expect(article.id).not.toBe(position.id);
      expect(
        await result(call("GET", `/articles/${article.id}`)),
      ).toMatchObject({ positions: [{ id: position.id }] });
      const command = {
        externalKey: randomUUID(),
        kind: "receipt",
        delta: 7,
        reason: "Synthetic receipt with lost reply",
      };
      const path = `/items/${position.id}/movements`;
      expect(
        await result(call("GET", `${path}/${command.externalKey}`)),
      ).toEqual({ movement: null });
      const original = await call("POST", path, command);
      expect(original.statusCode, original.body).toBe(200);
      const repeated = await result<{ id: string }>(
        call("POST", path, command),
      );
      expect(
        await result(call("GET", `${path}/${command.externalKey}`)),
      ).toMatchObject({ movement: { id: repeated.id, ...command } });
      const changed = await call("POST", path, { ...command, delta: 8 });
      expect(changed.statusCode).toBe(409);
      expect(changed.json()).toMatchObject({
        error: { code: "RETRY_CONFLICT" },
      });
      const persisted = await scoped(workspaceId, projectId, (tx) =>
        tx.financeStockMovement.findMany({
          where: { projectId, itemId: position.id },
        }),
      );
      expect(persisted.map((entry) => entry.id)).toEqual([repeated.id]);
      const updated = await result<Article>(
        call("PATCH", `/articles/${article.id}`, {
          version: article.version,
          name: "Renamed legacy item",
        }),
      );
      expect(updated.positions[0]).toMatchObject({
        id: position.id,
        onHand: 7,
      });
      const stock = await result<{
        items: ({ id: string } & Record<string, unknown>)[];
      }>(call("GET", "/items"));
      expect(stock.items.find((row) => row.id === position.id)).toMatchObject({
        ...data,
        variant: "Renamed legacy item",
        onHand: 7,
        reserved: 0,
      });
      expect(
        stock.items.find((row) => row.id === position.id),
      ).not.toHaveProperty("articleId");
      const expanded = await result<Article>(
        call("POST", `/articles/${article.id}/positions`, { location: "west" }),
      );
      const west = expanded.positions.find(
        (entry) => entry.location === "west",
      )!;
      await result(
        call("POST", `/items/${west.id}/movements`, {
          ...command,
          externalKey: randomUUID(),
          delta: 3,
        }),
      );
      for (const [location, onHand] of [
        ["", 10],
        ["north", 7],
        ["west", 3],
      ] as const) {
        const filter = location ? `&location=${location}` : "";
        expect(
          await result(call("GET", `/articles?q=LEGACY-BOOKING${filter}`)),
        ).toMatchObject({
          total: 1,
          items: [{ id: article.id, onHand, reserved: 0, available: onHand }],
        });
      }
    });

    it("keeps project isolation, role checks and module activation authoritative", async () => {
      const article = await create("AUTH-100");
      expect(
        (
          await call(
            "GET",
            `/articles/${article.id}`,
            undefined,
            "owner",
            sibling,
          )
        ).statusCode,
      ).toBe(404);
      expect(
        (await call("GET", "/articles", undefined, "owner", foreign))
          .statusCode,
      ).toBe(404);
      const disabledReply = await call(
        "GET",
        "/articles",
        undefined,
        "owner",
        disabled,
      );
      expect(disabledReply.statusCode).toBe(404);
      expect(disabledReply.json()).toMatchObject({
        error: { code: "MODULE_DISABLED" },
      });
      expect(
        (
          await call(
            "PATCH",
            `/articles/${article.id}`,
            { version: article.version, name: "Unauthorized" },
            "viewer",
          )
        ).statusCode,
      ).toBe(403);
      const outside = await result<{ id: string }>(
        call(
          "POST",
          "/categories",
          { name: "Outside", parentId: null, sortOrder: 0 },
          "owner",
          sibling,
        ),
      );
      expect(
        (
          await call("PATCH", `/articles/${article.id}`, {
            version: article.version,
            categoryIds: [outside.id],
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await call("POST", "/categories", {
            name: "Invalid parent",
            parentId: outside.id,
            sortOrder: 0,
          })
        ).statusCode,
      ).toBe(404);
    });
  },
);
