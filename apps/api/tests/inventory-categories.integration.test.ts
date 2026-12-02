import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

type Category = {
  id: string;
  name: string;
  parentId: string | null;
  sortOrder: number;
  categoryNumber: string;
  active: boolean;
  effectiveActive: boolean;
  version: number;
};
type Article = {
  id: string;
  sku: string;
  categoryIds: string[];
  primaryCategoryId: string | null;
  version: number;
};
type CategoryPage = {
  total: number;
  items: { id: string; primaryCategoryName: string | null }[];
  categories: (Category & { count: number })[];
};
type Person = "owner" | "editor" | "viewer";
type Method = "GET" | "POST" | "PATCH";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Inventory category management HTTP contract",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let projectId: string;
    let independent: string;
    let unavailable: string;
    let foreign: string;
    const users = new Map<Person, { id: string; cookie: string }>();
    const workspaces: string[] = [];

    function request(
      method: Method,
      path: string,
      data?: object,
      who: Person = "owner",
      project = projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${project}/inventory${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: users.get(who)!.cookie,
        },
        ...(data ? { payload: data } : {}),
      });
    }
    async function success<T>(
      response: ReturnType<typeof request>,
    ): Promise<T> {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json<T>();
    }
    async function failure(
      response: ReturnType<typeof request>,
      status: number,
      code?: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      if (code) expect(result.json()).toMatchObject({ error: { code } });
    }
    function createCategory(
      name: string,
      options: Partial<
        Pick<Category, "parentId" | "categoryNumber" | "active" | "sortOrder">
      > = {},
      project = projectId,
    ) {
      return success<Category>(
        request(
          "POST",
          "/categories",
          { name, parentId: null, sortOrder: 20, ...options },
          "owner",
          project,
        ),
      );
    }
    function createArticle(sku: string) {
      return success<Article>(
        request("POST", "/articles", { name: sku, sku, baseUnitCode: "piece" }),
      );
    }
    const articlePath = (a: Article) => `/articles/${a.id}`;
    const categoryPath = (c: Category) => `/categories/${c.id}`;
    const loadPage = (query: string) =>
      success<CategoryPage>(request("GET", `/articles?${query}`));

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      for (const [index, person] of (
        ["owner", "editor", "viewer"] as const
      ).entries()) {
        const email = `inventory-category-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic category ${person}` },
        });
        users.set(person, { id: user.id, cookie: "" });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.48.${index + 10}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const headers = response.headers["set-cookie"];
        users.get(person)!.cookie = (
          Array.isArray(headers) ? headers : [headers]
        )
          .map((entry) => entry!.split(";")[0])
          .join("; ");
      }
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic category organization",
          members: {
            create: [...users].map(([person, { id }]) => ({
              userId: id,
              role: person === "owner" ? "owner" : "viewer",
            })),
          },
        },
      });
      workspaceId = workspace.id;
      workspaces.push(workspaceId);
      async function createProject(name: string, enabled: boolean) {
        const { id } = await authDb.project.create({
          data: { workspaceId, name },
        });
        for (const person of ["editor", "viewer"] as const) {
          await authDb.projectMember.create({
            data: {
              workspaceId,
              projectId: id,
              userId: users.get(person)!.id,
              role: person,
            },
          });
        }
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
      }
      projectId = await createProject("Category pilot", true);
      independent = await createProject("Independent categories", true);
      unavailable = await createProject("Disabled Inventory", false);
      const outsider = await authDb.workspace.create({
        data: { name: "Foreign category organization" },
      });
      workspaces.push(outsider.id);
      foreign = (
        await authDb.project.create({
          data: { workspaceId: outsider.id, name: "Foreign taxonomy" },
        })
      ).id;
    });

    afterAll(async () => {
      await app?.close();
      await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
      await authDb.user.deleteMany({
        where: { id: { in: [...users.values()].map(({ id }) => id) } },
      });
    });

    it("allocates project-local numbers and owns explicit renames with optimistic versions", async () => {
      const first = await createCategory("First allocation");
      const second = await createCategory("Second allocation");
      expect(first).toMatchObject({
        categoryNumber: "CAT-000001",
        version: 1,
        active: true,
      });
      expect(second.categoryNumber).toBe("CAT-000002");
      expect(
        (await createCategory("Independent allocation", {}, independent))
          .categoryNumber,
      ).toBe(first.categoryNumber);

      const renamed = await success<Category>(
        request("PATCH", categoryPath(first), {
          version: first.version,
          categoryNumber: "   part-a-123   ",
        }),
      );
      expect(renamed).toMatchObject({
        id: first.id,
        categoryNumber: "PART-A-123",
        version: 2,
      });
      expect((await createCategory("New vacant number")).categoryNumber).toBe(
        first.categoryNumber,
      );
      await failure(
        request("POST", "/categories", {
          name: "Duplicate category number",
          parentId: null,
          sortOrder: 1,
          categoryNumber: "PART-a-123",
        }),
        409,
        "CATEGORY_NUMBER_CONFLICT",
      );
      await failure(
        request("PATCH", categoryPath(second), {
          version: second.version,
          categoryNumber: "PART-a-123",
        }),
        409,
        "CATEGORY_NUMBER_CONFLICT",
      );
      await failure(
        request("PATCH", categoryPath(first), {
          version: first.version,
          name: "Stale edit",
        }),
        409,
        "CATEGORY_VERSION_CONFLICT",
      );
      await failure(
        request("PATCH", categoryPath(first), {
          version: renamed.version,
          categoryNumber: "NOT A CODE",
        }),
        400,
      );
      expect(
        (
          await createCategory(
            "Independent explicit number",
            { categoryNumber: "PART-A-123" },
            independent,
          )
        ).categoryNumber,
      ).toBe(renamed.categoryNumber);
    });

    it("returns stable sibling ordering, recursive results and distinct counts for deep trees", async () => {
      const root = await createCategory("Deep root");
      const first = await createCategory("Identical sibling", {
        parentId: root.id,
        sortOrder: 2,
      });
      const second = await createCategory("Identical sibling", {
        parentId: root.id,
        sortOrder: 2,
      });
      const lower = await createCategory("Lower sort value", {
        parentId: root.id,
        sortOrder: 1,
      });
      let leaf = lower;
      for (let depth = 1; depth <= 24; depth++) {
        leaf = await createCategory(`Deep category ${depth}`, {
          parentId: leaf.id,
        });
      }
      const product = await createArticle("CATEGORY-DEEP");
      const current = await success<Article>(
        request("PATCH", articlePath(product), {
          version: product.version,
          categoryIds: [first.id, leaf.id],
          primaryCategoryId: leaf.id,
        }),
      );
      expect(current.primaryCategoryId).toBe(leaf.id);
      const query = `q=CATEGORY-DEEP&category=${root.id}`;
      const recursive = await loadPage(query);
      expect(recursive).toMatchObject({
        total: 1,
        items: [{ id: product.id, primaryCategoryName: leaf.name }],
      });
      expect(recursive.categories.find(({ id }) => id === root.id)?.count).toBe(
        1,
      );
      expect(
        recursive.categories
          .filter(({ parentId }) => parentId === root.id)
          .map(({ id }) => id),
      ).toEqual([lower.id, ...[first.id, second.id].sort()]);
      const direct = await loadPage(`${query}&descendants=false`);
      expect(direct).toMatchObject({ total: 0, items: [] });
      expect(direct.categories.find(({ id }) => id === root.id)?.count).toBe(0);
    });

    it("moves one subtree intact, serializes competing parents and copies only a category", async () => {
      const oldRoot = await createCategory("Move origin");
      const moving = await createCategory("Movable node", {
        parentId: oldRoot.id,
      });
      const child = await createCategory("Preserved descendant", {
        parentId: moving.id,
      });
      const target = await createCategory("Move destination");
      const product = await createArticle("CATEGORY-MOVE");
      const assigned = await success<Article>(
        request("PATCH", articlePath(product), {
          version: product.version,
          categoryIds: [moving.id, child.id],
          primaryCategoryId: moving.id,
        }),
      );
      await failure(
        request("PATCH", categoryPath(moving), {
          version: moving.version,
          parentId: child.id,
        }),
        409,
        "CATEGORY_CYCLE",
      );
      await failure(
        request("PATCH", categoryPath(moving), {
          version: moving.version,
          parentId: moving.id,
        }),
        409,
        "CATEGORY_CYCLE",
      );
      const moved = await success<Category>(
        request("PATCH", categoryPath(moving), {
          version: moving.version,
          parentId: target.id,
          sortOrder: 4,
        }),
      );
      expect(moved).toMatchObject({
        id: moving.id,
        categoryNumber: moving.categoryNumber,
        parentId: target.id,
        sortOrder: 4,
      });
      const queried = await loadPage(`q=CATEGORY-MOVE&category=${target.id}`);
      expect(queried.items.map(({ id }) => id)).toEqual([product.id]);
      expect(
        queried.categories.find(({ id }) => id === child.id)?.parentId,
      ).toBe(moving.id);
      expect(
        await success<Article>(request("GET", articlePath(product))),
      ).toEqual(assigned);
      expect(
        (await loadPage(`q=CATEGORY-MOVE&category=${oldRoot.id}`)).total,
      ).toBe(0);

      const duplicate = await success<Category>(
        request("POST", `${categoryPath(moving)}/duplicate`, {
          version: moved.version,
          name: "Disabled category copy",
          active: false,
          parentId: target.id,
          sortOrder: 5,
        }),
      );
      expect(duplicate).toMatchObject({
        name: "Disabled category copy",
        active: false,
        effectiveActive: false,
        parentId: target.id,
        sortOrder: 5,
      });
      expect(duplicate.id).not.toBe(moving.id);
      expect(duplicate.categoryNumber).not.toBe(moving.categoryNumber);
      await failure(
        request("POST", `${categoryPath(moving)}/duplicate`, {
          version: moving.version,
          name: "Stale copy",
          active: true,
          parentId: null,
          sortOrder: 1,
        }),
        409,
        "CATEGORY_VERSION_CONFLICT",
      );
      const copyPage = await loadPage(
        `q=CATEGORY-MOVE&category=${duplicate.id}`,
      );
      expect(copyPage.total).toBe(0);
      expect(
        copyPage.categories.some(({ parentId }) => parentId === duplicate.id),
      ).toBe(false);

      const [left, right] = await Promise.all([
        createCategory("Competing left"),
        createCategory("Competing right"),
      ]);
      const changes = await Promise.all([
        request("PATCH", categoryPath(left), {
          version: left.version,
          parentId: right.id,
        }),
        request("PATCH", categoryPath(right), {
          version: right.version,
          parentId: left.id,
        }),
      ]);
      expect(changes.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      expect(
        changes.find(({ statusCode }) => statusCode === 409)!.json(),
      ).toMatchObject({ error: { code: "CATEGORY_CYCLE" } });
    });

    it("shows archive impact, retains existing assignments and reactivates individual child states", async () => {
      const root = await createCategory("Archiving parent");
      const child = await createCategory("Individually active", {
        parentId: root.id,
      });
      const other = await createCategory("Individually inactive", {
        parentId: root.id,
        active: false,
      });
      const attached = await createArticle("CATEGORY-ARCHIVE-A");
      const fresh = await createArticle("CATEGORY-ARCHIVE-B");
      const assigned = await success<Article>(
        request("PATCH", articlePath(attached), {
          version: attached.version,
          categoryIds: [root.id, child.id],
          primaryCategoryId: child.id,
        }),
      );
      const impact = await success(
        request("GET", `${categoryPath(root)}/impact`),
      );
      expect(impact).toMatchObject({
        descendants: expect.arrayContaining([
          expect.objectContaining({ id: child.id }),
          expect.objectContaining({ id: other.id }),
        ]),
        articles: [{ id: attached.id, sku: attached.sku, name: attached.sku }],
        articleCount: 1,
        assignmentCount: 2,
        primaryArticleCount: 1,
      });
      const archived = await success<Category>(
        request("PATCH", categoryPath(root), {
          version: root.version,
          active: false,
        }),
      );
      expect(archived).toMatchObject({ active: false, effectiveActive: false });
      const archive = await loadPage(`q=CATEGORY-ARCHIVE&category=${root.id}`);
      expect(archive).toMatchObject({
        total: 1,
        items: [{ id: attached.id, primaryCategoryName: child.name }],
      });
      expect(
        archive.categories.find(({ id }) => id === child.id),
      ).toMatchObject({ active: true, effectiveActive: false });
      expect(
        await success<Article>(request("GET", articlePath(attached))),
      ).toEqual(assigned);
      await failure(
        request("PATCH", articlePath(fresh), {
          version: fresh.version,
          categoryIds: [child.id],
        }),
        409,
        "ARTICLE_CATEGORY_INACTIVE",
      );
      await failure(
        request("PATCH", articlePath(attached), {
          version: assigned.version,
          primaryCategoryId: root.id,
        }),
        409,
        "ARTICLE_CATEGORY_INACTIVE",
      );
      const retained = await success<Article>(
        request("PATCH", articlePath(attached), {
          version: assigned.version,
          categoryIds: [child.id, root.id],
          name: "Edit with retained inactive categories",
        }),
      );
      expect(retained.primaryCategoryId).toBe(child.id);
      const cleared = await success<Article>(
        request("PATCH", articlePath(attached), {
          version: retained.version,
          primaryCategoryId: null,
        }),
      );
      expect(cleared.primaryCategoryId).toBeNull();

      const reactivated = await success<Category>(
        request("PATCH", categoryPath(root), {
          version: archived.version,
          active: true,
        }),
      );
      expect(reactivated.effectiveActive).toBe(true);
      const after = await loadPage("q=CATEGORY-ARCHIVE");
      expect(after.categories.find(({ id }) => id === child.id)).toMatchObject({
        active: true,
        effectiveActive: true,
      });
      expect(after.categories.find(({ id }) => id === other.id)).toMatchObject({
        active: false,
        effectiveActive: false,
      });
      expect(
        await success<Article>(
          request("PATCH", articlePath(fresh), {
            version: fresh.version,
            categoryIds: [child.id],
            primaryCategoryId: child.id,
          }),
        ),
      ).toMatchObject({ primaryCategoryId: child.id });
    });

    it("keeps the primary inside the assignment set through version races and removals", async () => {
      const [first, second, unrelated] = await Promise.all([
        createCategory("Primary first"),
        createCategory("Primary second"),
        createCategory("Unassigned category"),
      ]);
      const product = await createArticle("CATEGORY-PRIMARY");
      const assigned = await success<Article>(
        request("PATCH", articlePath(product), {
          version: product.version,
          categoryIds: [first.id, second.id],
        }),
      );
      expect(assigned.primaryCategoryId).toBeNull();
      await failure(
        request("PATCH", articlePath(product), {
          version: assigned.version,
          primaryCategoryId: unrelated.id,
        }),
        400,
        "ARTICLE_PRIMARY_CATEGORY_INVALID",
      );
      await failure(
        request("PATCH", articlePath(product), {
          version: assigned.version,
          categoryIds: [first.id, first.id],
        }),
        400,
      );

      const writes = await Promise.all(
        [first, second].map((choice) =>
          request("PATCH", articlePath(product), {
            version: assigned.version,
            primaryCategoryId: choice.id,
          }),
        ),
      );
      expect(writes.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      expect(
        writes.find(({ statusCode }) => statusCode === 409)!.json(),
      ).toMatchObject({ error: { code: "ARTICLE_VERSION_CONFLICT" } });
      const saved = writes
        .find(({ statusCode }) => statusCode === 200)!
        .json<Article>();
      expect(saved.categoryIds).toHaveLength(2);
      expect(saved.categoryIds).toContain(saved.primaryCategoryId);
      const remaining = saved.categoryIds.find(
        (id) => id !== saved.primaryCategoryId,
      )!;
      await failure(
        request("PATCH", articlePath(product), {
          version: saved.version,
          categoryIds: [remaining],
          primaryCategoryId: saved.primaryCategoryId,
        }),
        400,
        "ARTICLE_PRIMARY_CATEGORY_INVALID",
      );
      expect(
        await success<Article>(request("GET", articlePath(product))),
      ).toEqual(saved);
      const removed = await success<Article>(
        request("PATCH", articlePath(product), {
          version: saved.version,
          categoryIds: [remaining],
        }),
      );
      expect(removed).toMatchObject({
        categoryIds: [remaining],
        primaryCategoryId: null,
      });
    });

    it("sorts by the primary category before pagination and keeps unclassified records last", async () => {
      const a = await createCategory("AAA sorting group");
      const z = await createCategory("ZZZ sorting group");
      const p1 = await createArticle("CATEGORY-SORT-1");
      const p2 = await createArticle("CATEGORY-SORT-2");
      const p3 = await createArticle("CATEGORY-SORT-3");
      for (const [product, category] of [
        [p1, a],
        [p2, z],
      ] as const) {
        await success<Article>(
          request("PATCH", articlePath(product), {
            version: product.version,
            categoryIds: [category.id],
            primaryCategoryId: category.id,
          }),
        );
      }
      for (const [direction, expected] of [
        ["asc", [p1, p2, p3]],
        ["desc", [p2, p1, p3]],
      ] as const) {
        const pages = await Promise.all(
          [1, 2, 3].map((page) =>
            loadPage(
              `q=CATEGORY-SORT&sort=primaryCategoryName&direction=${direction}&pageSize=1&page=${page}`,
            ),
          ),
        );
        expect(pages.flatMap(({ items }) => items.map(({ id }) => id))).toEqual(
          expected.map(({ id }) => id),
        );
        expect(pages[2]!.items[0]!.primaryCategoryName).toBeNull();
      }
    });

    it("enforces project scope, disabled modules, roles and the installed Inventory entitlement", async () => {
      const root = await createCategory("Permission fixture");
      const other = await createCategory(
        "Sibling project category",
        {},
        independent,
      );
      const product = await createArticle("CATEGORY-PERMISSION");
      await failure(
        request("POST", "/categories", {
          name: "Cross-project parent",
          parentId: other.id,
          sortOrder: 0,
        }),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("PATCH", articlePath(product), {
          version: product.version,
          categoryIds: [other.id],
          primaryCategoryId: other.id,
        }),
        404,
        "ARTICLE_CATEGORY_INVALID",
      );
      await failure(
        request("GET", `${categoryPath(other)}/impact`),
        404,
        "NOT_FOUND",
      );
      await failure(
        request(
          "GET",
          `${categoryPath(root)}/impact`,
          undefined,
          "owner",
          foreign,
        ),
        404,
      );
      await failure(
        request(
          "GET",
          `${categoryPath(root)}/impact`,
          undefined,
          "owner",
          unavailable,
        ),
        404,
        "MODULE_DISABLED",
      );
      await failure(
        request(
          "POST",
          `${categoryPath(root)}/duplicate`,
          {
            version: root.version,
            name: "Viewer copy",
            parentId: null,
            sortOrder: 0,
            active: true,
          },
          "viewer",
        ),
        403,
      );
      await failure(
        request(
          "PATCH",
          articlePath(product),
          {
            version: product.version,
            categoryIds: [root.id],
          },
          "viewer",
        ),
        403,
      );
      const editor = await success<Category>(
        request(
          "PATCH",
          categoryPath(root),
          {
            version: root.version,
            name: "Editor category",
          },
          "editor",
        ),
      );
      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId,
          projectId,
          userId: users.get("editor")!.id,
          moduleId: "inventory",
          role: "none",
          changedBy: users.get("owner")!.id,
        },
      });
      await failure(
        request("GET", `${categoryPath(root)}/impact`, undefined, "editor"),
        404,
        "MODULE_NOT_AVAILABLE",
      );
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(["knowledge"]),
      }));
      try {
        await failure(
          request("GET", `${categoryPath(root)}/impact`),
          403,
          "MODULE_ENTITLEMENT_REQUIRED",
        );
        await failure(
          request("POST", `${categoryPath(root)}/duplicate`, {
            version: editor.version,
            name: "License restriction",
            parentId: null,
            sortOrder: 1,
            active: true,
          }),
          403,
          "MODULE_ENTITLEMENT_REQUIRED",
        );
        await failure(
          request("PATCH", articlePath(product), {
            version: product.version,
            categoryIds: [root.id],
          }),
          403,
          "MODULE_ENTITLEMENT_REQUIRED",
        );
      } finally {
        setEntitlementsResolver();
      }
      expect(
        await success<Article>(request("GET", articlePath(product))),
      ).toMatchObject({
        version: product.version,
        categoryIds: [],
        primaryCategoryId: null,
      });
    });
  },
);
