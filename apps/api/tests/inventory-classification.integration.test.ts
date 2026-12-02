import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

type Person = "owner" | "editor" | "viewer";
type Method = "GET" | "POST" | "PATCH" | "PUT";
type Managed = {
  id: string;
  name: string;
  active: boolean;
  articleCount: number;
  version: number;
};
type ItemGroup = Managed & {
  groupNumber: string;
  sortOrder: number;
  description: string | null;
};
type Tag = Managed & {
  color: string;
  domain: string;
};
type Article = {
  id: string;
  sku: string;
  name: string;
  version: number;
  itemGroupId: string | null;
  itemGroup: Pick<ItemGroup, "id" | "name" | "groupNumber" | "active"> | null;
  tags: Pick<Tag, "id" | "name" | "color" | "active">[];
  categoryIds: string[];
  primaryCategoryId: string | null;
};
type Page<T> = { items: T[]; total: number };

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Inventory merchandise groups and article tags",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let projectId: string;
    let sibling: string;
    let disabled: string;
    let foreign: string;
    const users = new Map<
      Person,
      { id: string; cookie: string; email: string }
    >();
    const orgs: string[] = [];

    function request(
      method: Method,
      route: string,
      data?: object,
      who: Person = "owner",
      project = projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${project}${route}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: users.get(who)!.cookie,
        },
        ...(data ? { payload: data } : {}),
      });
    }
    function inventory(
      method: Method,
      route: string,
      data?: object,
      who: Person = "owner",
      project = projectId,
    ) {
      return request(method, `/inventory${route}`, data, who, project);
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

    const group = (data: object, project = projectId) =>
      success<ItemGroup>(
        inventory("POST", "/item-groups", data, "owner", project),
      );
    const tag = (data: object, project = projectId) =>
      success<Tag>(inventory("POST", "/article-tags", data, "owner", project));
    const patchGroup = (record: ItemGroup, data: object) =>
      success<ItemGroup>(
        inventory("PATCH", "/item-groups/" + record.id, {
          version: record.version,
          ...data,
        }),
      );
    const patchTag = (record: Tag, data: object) =>
      success<Tag>(
        inventory("PATCH", "/article-tags/" + record.id, {
          version: record.version,
          ...data,
        }),
      );
    const addArticle = (sku: string, fields: object = {}) =>
      success<Article>(
        inventory("POST", "/articles", {
          sku,
          name: sku,
          baseUnitCode: "piece",
          ...fields,
        }),
      );
    const readArticle = (id: string) =>
      success<Article>(inventory("GET", "/articles/" + id));
    const patchArticle = (record: Article, data: object) =>
      success<Article>(
        inventory("PATCH", "/articles/" + record.id, {
          version: record.version,
          ...data,
        }),
      );
    const articlePage = (filters: Record<string, string>) =>
      success<Page<Article>>(
        inventory("GET", "/articles?" + new URLSearchParams(filters)),
      );

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_CRM: "true",
        ORBIT_FINANCE: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      for (const [index, person] of (
        ["owner", "editor", "viewer"] as const
      ).entries()) {
        const email = `inventory-taxonomy-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic taxonomy ${person}` },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${index + 10}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const headers = response.headers["set-cookie"];
        users.set(person, {
          id: user.id,
          email,
          cookie: (Array.isArray(headers) ? headers : [headers])
            .map((entry) => entry!.split(";")[0])
            .join("; "),
        });
      }
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic taxonomy organization",
          members: {
            create: [...users].map(([person, { id }]) => ({
              userId: id,
              role: person === "owner" ? "owner" : "viewer",
            })),
          },
        },
      });
      workspaceId = workspace.id;
      orgs.push(workspaceId);
      async function createProject(name: string, enabled: boolean) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name,
            members: {
              create: (["editor", "viewer"] as const).map((role) => ({
                userId: users.get(role)!.id,
                role,
              })),
            },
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
      }
      projectId = await createProject("Directory pilot", true);
      sibling = await createProject("Independent taxonomy", true);
      disabled = await createProject("Disabled Inventory", false);
      const outsider = await authDb.workspace.create({
        data: {
          name: "Foreign taxonomy organization",
          projects: { create: { name: "Foreign taxonomy" } },
        },
        include: { projects: true },
      });
      orgs.push(outsider.id);
      foreign = outsider.projects[0]!.id;
    });

    afterAll(async () => {
      await app?.close();
      await authDb.workspace.deleteMany({ where: { id: { in: orgs } } });
      await authDb.user.deleteMany({
        where: { id: { in: [...users.values()].map(({ id }) => id) } },
      });
    });

    it("allocates project-local numbers, searches and edits versioned groups", async () => {
      const first = await group({
        name: "Synthetic Distribution",
        sortOrder: 20,
      });
      expect(first.groupNumber).toBe("WG-000001");
      const [second, third] = await Promise.all([
        group({ name: "Synthetic Group B", sortOrder: 10 }),
        group({ name: "Synthetic Group C", sortOrder: 30 }),
      ]);
      expect([second.groupNumber, third.groupNumber].sort()).toEqual([
        "WG-000002",
        "WG-000003",
      ]);
      expect(
        (await group({ name: "Independent Group" }, sibling)).groupNumber,
      ).toBe(first.groupNumber);
      await failure(
        inventory("POST", "/item-groups", {
          groupNumber: " wg-000001 ",
          name: "Duplicate number",
        }),
        409,
        "INVENTORY_ITEM_GROUP_NUMBER_CONFLICT",
      );
      const patched = await patchGroup(first, {
        name: "Synthetic Distribution Revised",
        groupNumber: "trade_42",
        description: "Current commercial category",
      });
      expect(patched).toMatchObject({
        id: first.id,
        groupNumber: "TRADE_42",
        name: "Synthetic Distribution Revised",
        description: "Current commercial category",
        version: first.version + 1,
      });
      const searched = await success<Page<ItemGroup>>(
        inventory("GET", "/item-groups?q=trade_42&status=active"),
      );
      expect(searched.items.map(({ id }) => id)).toEqual([first.id]);
      await failure(
        inventory("PATCH", "/item-groups/" + first.id, {
          version: first.version,
          sortOrder: 2,
        }),
        409,
        "INVENTORY_ITEM_GROUP_VERSION_CONFLICT",
      );
    });

    it("keeps group links independent of categories and retains an archived reference until removal", async () => {
      const category = await success<{ id: string }>(
        inventory("POST", "/categories", {
          name: "Group classification fixture category",
          parentId: null,
          sortOrder: 0,
        }),
      );
      const previous = await group({ name: "Source group" });
      const next = await group({ name: "Destination group" });
      const article = await patchArticle(await addArticle("GROUP-REF"), {
        categoryIds: [category.id],
        primaryCategoryId: category.id,
      });
      expect(article.itemGroup).toBeNull();
      const assigned = await patchArticle(article, {
        itemGroupId: previous.id,
      });
      expect(assigned).toMatchObject({
        itemGroupId: previous.id,
        primaryCategoryId: category.id,
      });
      const moved = await patchArticle(assigned, { itemGroupId: next.id });
      expect(moved).toMatchObject({
        id: article.id,
        itemGroupId: next.id,
        categoryIds: [category.id],
      });
      expect(
        (await success<ItemGroup>(inventory("GET", "/item-groups/" + next.id)))
          .articleCount,
      ).toBe(1);
      expect(
        (await articlePage({ itemGroupId: next.id })).items.map(({ id }) => id),
      ).toEqual([article.id]);
      await patchGroup(next, { active: false });
      expect((await readArticle(article.id)).itemGroup).toMatchObject({
        id: next.id,
        active: false,
      });
      expect(
        (await patchArticle(moved, { name: "Unrelated edit" })).itemGroupId,
      ).toBe(next.id);
      await failure(
        inventory("POST", "/articles", {
          sku: "INACTIVE-GRP",
          name: "Rejected group",
          baseUnitCode: "piece",
          itemGroupId: next.id,
        }),
        409,
        "INVENTORY_ITEM_GROUP_INACTIVE",
      );
      const latest = await readArticle(article.id);
      expect(await patchArticle(latest, { itemGroupId: null })).toMatchObject({
        id: article.id,
        itemGroup: null,
        primaryCategoryId: category.id,
      });
      const listed = await success<Page<ItemGroup>>(
        inventory("GET", "/item-groups?status=inactive"),
      );
      expect(listed.items).toContainEqual(
        expect.objectContaining({
          id: next.id,
          active: false,
          articleCount: 0,
        }),
      );
    });

    it("normalizes names by domain, rejects duplicate assignments, and preserves renamed and recolored tags", async () => {
      const red = await tag({ name: "  Data   Review ", color: "red" });
      const yellow = await tag({ name: "Sale", color: "yellow" });
      expect(red).toMatchObject({
        name: "Data Review",
        color: "red",
        domain: "inventory.article",
      });
      expect(
        (await tag({ name: "data review", color: "green" }, sibling)).domain,
      ).toBe("inventory.article");
      await failure(
        inventory("POST", "/article-tags", {
          name: "data\tREVIEW",
          color: "blue",
        }),
        409,
        "ERP_TAG_NAME_CONFLICT",
      );
      await failure(
        inventory("POST", "/article-tags", {
          name: "Unsupported color",
          color: "transparent",
        }),
        400,
      );
      await failure(
        inventory("POST", "/article-tags", {
          name: "Other domain",
          color: "gray",
          domain: "crm.customer",
        }),
        400,
      );
      await failure(
        inventory("POST", "/articles", {
          sku: "DUPL-TAG",
          name: "Duplicate",
          baseUnitCode: "piece",
          tagIds: [red.id, red.id],
        }),
        400,
      );
      const article = await addArticle("TAG-REF", {
        tagIds: [red.id, yellow.id],
      });
      expect(article.tags.map(({ id }) => id).sort()).toEqual(
        [red.id, yellow.id].sort(),
      );
      const renamed = await patchTag(red, {
        name: "Review complete",
        color: "green",
      });
      expect(renamed.articleCount).toBe(1);
      expect((await readArticle(article.id)).tags).toContainEqual({
        id: red.id,
        name: "Review complete",
        color: "green",
        active: true,
      });
      const found = await success<Page<Tag>>(
        inventory("GET", "/article-tags?q=review%20%20complete"),
      );
      expect(found.items.map(({ id }) => id)).toEqual([red.id]);
      await failure(
        inventory("PATCH", "/article-tags/" + red.id, {
          version: red.version,
          color: "orange",
        }),
        409,
        "ERP_TAG_VERSION_CONFLICT",
      );
      await patchTag(renamed, { active: false });
      expect(
        (
          await patchArticle(article, {
            name: "Kept both tags",
            tagIds: [red.id, yellow.id],
          })
        ).tags,
      ).toContainEqual({
        id: red.id,
        name: "Review complete",
        color: "green",
        active: false,
      });
      await failure(
        inventory("POST", "/articles", {
          sku: "INACTIVE-TAG",
          name: "Rejected tag",
          baseUnitCode: "piece",
          tagIds: [red.id],
        }),
        409,
        "INVENTORY_ARTICLE_TAG_INACTIVE",
      );
      expect(
        (
          await patchArticle(await readArticle(article.id), {
            tagIds: [yellow.id],
          })
        ).tags.map(({ id }) => id),
      ).toEqual([yellow.id]);
    });

    it("combines tag intersection and group filters with category and maker/brand before stable pagination", async () => {
      const category = await success<{ id: string }>(
        inventory("POST", "/categories", {
          name: "Filter fixture category",
          parentId: null,
          sortOrder: 0,
        }),
      );
      const manufacture = await success<{ id: string }>(
        inventory("POST", "/manufacturers", {
          partnerName: "Filter fixture maker",
        }),
      );
      const brand = await success<{ id: string }>(
        inventory("POST", "/brands", { name: "Filter fixture brand" }),
      );
      const rightGroup = await group({ name: "Filter fixture group" });
      const first = await tag({ name: "Filter red", color: "red" });
      const second = await tag({ name: "Filter gray", color: "gray" });
      const filters = {
        category: category.id,
        manufacturerId: manufacture.id,
        brandId: brand.id,
        itemGroupId: rightGroup.id,
        tagIds: [first.id, second.id].join(","),
        sort: "name",
        direction: "desc",
        pageSize: "1",
      };
      const createFiltered = async (sku: string, fields: object) =>
        patchArticle(
          await addArticle(sku, {
            manufacturerId: manufacture.id,
            brandId: brand.id,
            itemGroupId: rightGroup.id,
            ...fields,
          }),
          {
            categoryIds: [category.id],
            primaryCategoryId: category.id,
          },
        );
      const alpha = await createFiltered("CLF-ALPHA", {
        tagIds: [first.id, second.id],
      });
      const bravo = await createFiltered("CLF-BRAVO", {
        tagIds: [second.id, first.id],
      });
      await createFiltered("CLF-ONLY-ONE", { tagIds: [first.id] });
      await createFiltered("CLF-WRONG-BRAND", {
        brandId: null,
        tagIds: [first.id, second.id],
      });
      const empty = await createFiltered("CLF-EMPTY", { itemGroupId: null });
      expect(await articlePage(filters)).toMatchObject({
        total: 2,
        items: [{ id: bravo.id }],
      });
      expect(await articlePage({ ...filters, page: "2" })).toMatchObject({
        total: 2,
        items: [{ id: alpha.id }],
      });
      expect(
        await articlePage({
          q: "CLF-",
          withoutItemGroup: "true",
          withoutTags: "true",
        }),
      ).toMatchObject({ total: 1, items: [{ id: empty.id }] });
      const inverse = await articlePage({
        tagIds: first.id,
        itemGroupId: rightGroup.id,
        sort: "itemGroupNumber",
      });
      expect(inverse.total).toBe(4);
      expect(new Set(inverse.items.map(({ id }) => id)).size).toBe(4);
      await failure(
        inventory(
          "GET",
          "/articles?" +
            new URLSearchParams({
              withoutTags: "true",
              tagIds: first.id,
            }),
        ),
        400,
      );
    });

    it("makes article writes versioned and atomic across classifications", async () => {
      const own = await group({ name: "Optimistic group" });
      const red = await tag({ name: "Optimistic first", color: "red" });
      const green = await tag({ name: "Optimistic second", color: "green" });
      const article = await addArticle("CLF-ATOMIC");
      const calls = [
        { itemGroupId: own.id, tagIds: [red.id] },
        { itemGroupId: null, tagIds: [green.id] },
      ];
      const responses = await Promise.all(
        calls.map((data) =>
          inventory("PATCH", "/articles/" + article.id, {
            version: article.version,
            ...data,
          }),
        ),
      );
      expect(responses.map((response) => response.statusCode).sort()).toEqual([
        200, 409,
      ]);
      const winner =
        calls[responses.findIndex((response) => response.statusCode === 200)]!;
      const current = await readArticle(article.id);
      expect(current.itemGroupId).toBe(winner.itemGroupId);
      expect(current.tags.map(({ id }) => id)).toEqual(winner.tagIds);
      const unused = await tag({ name: "Archived on creation", color: "gray" });
      const archived = await patchTag(unused, { active: false });
      await failure(
        inventory("PATCH", "/articles/" + article.id, {
          version: current.version,
          itemGroupId: current.itemGroupId ? null : own.id,
          tagIds: [archived.id],
        }),
        409,
        "INVENTORY_ARTICLE_TAG_INACTIVE",
      );
      expect(await readArticle(article.id)).toMatchObject({
        version: current.version,
        itemGroupId: current.itemGroupId,
        tags: current.tags,
      });
    });

    it("keeps assignments and preferences project-scoped and needs only Inventory entitlement", async () => {
      const elsewhereGroup = await group({ name: "Sibling group" }, sibling);
      const elsewhereTag = await tag(
        { name: "Sibling tag", color: "purple" },
        sibling,
      );
      await failure(
        inventory("GET", "/item-groups/" + elsewhereGroup.id),
        404,
        "NOT_FOUND",
      );
      await failure(
        inventory("GET", "/article-tags/" + elsewhereTag.id),
        404,
        "NOT_FOUND",
      );
      await failure(
        inventory("POST", "/articles", {
          sku: "CROSS-GROUP",
          name: "Rejected group",
          baseUnitCode: "piece",
          itemGroupId: elsewhereGroup.id,
        }),
        404,
      );
      await failure(
        inventory("POST", "/articles", {
          sku: "CROSS-TAG",
          name: "Rejected tag",
          baseUnitCode: "piece",
          tagIds: [elsewhereTag.id],
        }),
        404,
      );
      await failure(
        inventory("GET", "/article-tags", undefined, "owner", foreign),
        404,
        "NOT_FOUND",
      );
      await failure(
        inventory("GET", "/article-tags", undefined, "owner", disabled),
        404,
        "MODULE_DISABLED",
      );
      await failure(
        inventory(
          "POST",
          "/article-tags",
          { name: "Read Only", color: "green" },
          "viewer",
        ),
        403,
      );
      await failure(
        inventory("POST", "/item-groups", { name: "Read Only" }, "viewer"),
        403,
      );
      await success<Tag>(
        inventory(
          "POST",
          "/article-tags",
          { name: "Editor tag", color: "blue" },
          "editor",
        ),
      );
      const preference = {
        columns: [{ id: "groupNumber", visible: true, width: 180 }],
        sort: { id: "groupNumber", direction: "asc" },
      };
      expect(
        await success(
          inventory("PUT", "/item-group-list-preference", { preference }),
        ),
      ).toEqual({ preference });
      expect(
        await success(inventory("GET", "/item-group-list-preference")),
      ).toEqual({ preference });
      expect(
        await success(
          inventory("GET", "/item-group-list-preference", undefined, "editor"),
        ),
      ).toEqual({ preference: null });
      expect(
        await success(
          inventory(
            "GET",
            "/item-group-list-preference",
            undefined,
            "owner",
            sibling,
          ),
        ),
      ).toEqual({ preference: null });
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(["inventory"]),
      }));
      try {
        expect((await group({ name: "Inventory only group" })).name).toBe(
          "Inventory only group",
        );
        expect(
          (await tag({ name: "Inventory only tag", color: "pink" })).name,
        ).toBe("Inventory only tag");
        const enabled = await scoped(workspaceId, projectId, (tx) =>
          tx.projectModule.findMany({
            where: { workspaceId, projectId, enabled: true },
            select: { moduleId: true },
          }),
        );
        expect(enabled).toEqual([{ moduleId: "inventory" }]);
      } finally {
        setEntitlementsResolver();
      }
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(["knowledge"]),
      }));
      try {
        await failure(
          inventory("GET", "/item-groups"),
          403,
          "MODULE_ENTITLEMENT_REQUIRED",
        );
        await failure(
          inventory("POST", "/article-tags", {
            name: "Unlicensed tag",
            color: "gray",
          }),
          403,
          "MODULE_ENTITLEMENT_REQUIRED",
        );
      } finally {
        setEntitlementsResolver();
      }
    });
  },
);
