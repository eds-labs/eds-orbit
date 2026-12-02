import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { erpCountryCodes } from "../../../packages/module-contracts/src/countries.ts";
import { makeAuth } from "../src/auth.ts";
import { calendarDay } from "../src/modules/inventory/article-master.ts";
import { buildServer } from "../src/server.ts";

type Role = "owner" | "editor";
type Method = "GET" | "POST" | "PATCH" | "PUT";
type Article = {
  id: string;
  sku: string;
  version: number;
  positions: { id: string; onHand: number }[];
  attributeQuality: "complete" | "incomplete" | "conflict";
  master: {
    lifecycle: string;
    articleType: string;
    stockMode: string;
    releasedAt: string | null;
    condition: string;
    salesEnabled: boolean;
    purchasingEnabled: boolean;
    taxClass: {
      id: string;
      code: string;
      name: string;
      active: boolean;
    } | null;
    eligibility: Record<"sale" | "purchase" | "stock", string | null>;
  };
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP01.4b article master and lifecycle",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let project: string;
    let otherProject: string;
    const accounts = new Map<Role, { id: string; cookie: string }>();
    let requestNo = 0;

    function call(
      method: Method,
      path: string,
      payload?: object,
      role: Role = "owner",
      projectId = project,
    ) {
      requestNo += 1;
      return app.inject({
        method,
        url: "/api/projects/" + projectId + "/inventory" + path,
        remoteAddress: [
          198,
          19,
          Math.floor(requestNo / 250),
          (requestNo % 250) + 1,
        ].join("."),
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: accounts.get(role)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    }

    async function ok<T>(request: ReturnType<typeof call>) {
      const response = await request;
      expect(response.statusCode, response.body).toBe(200);
      return response.json<T>();
    }

    async function fails(
      request: ReturnType<typeof call>,
      status: number,
      code?: string,
    ) {
      const response = await request;
      expect(response.statusCode, response.body).toBe(status);
      if (code) expect(response.json()).toMatchObject({ error: { code } });
    }

    const create = (sku: string, extra: object = {}, projectId = project) =>
      ok<Article>(
        call(
          "POST",
          "/articles",
          { sku, name: sku, baseUnitCode: "piece", ...extra },
          "owner",
          projectId,
        ),
      );
    const read = (id: string) => ok<Article>(call("GET", "/articles/" + id));
    const edit = (article: Article, extra: object) =>
      ok<Article>(
        call("PATCH", "/articles/" + article.id, {
          version: article.version,
          ...extra,
        }),
      );
    const change = (article: Article, target: string) =>
      call("POST", "/articles/" + article.id + "/lifecycle", {
        version: article.version,
        target,
      });
    const review = (article: Article, target: string) =>
      ok<{
        version: number;
        allowed: boolean;
        blockers: string[];
        impact: object;
      }>(
        call(
          "GET",
          "/articles/" + article.id + "/lifecycle-impact?target=" + target,
        ),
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
      for (const role of ["owner", "editor"] as const) {
        const email = "master-lifecycle-" + randomUUID() + "@example.invalid";
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: role },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: role === "owner" ? "198.18.92.10" : "198.18.92.11",
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const cookie = (
          Array.isArray(response.headers["set-cookie"])
            ? response.headers["set-cookie"]
            : [response.headers["set-cookie"]]
        )
          .map((entry) => entry!.split(";")[0])
          .join("; ");
        accounts.set(role, { id: user.id, cookie });
      }
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic Master Accounts",
          members: {
            create: [
              { userId: accounts.get("owner")!.id, role: "owner" },
              { userId: accounts.get("editor")!.id, role: "viewer" },
            ],
          },
        },
      });
      workspaceId = workspace.id;
      const addProject = async () => {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name: "Scoped Master fixtures",
            timezone: "Europe/Berlin",
            members: {
              create: [{ userId: accounts.get("editor")!.id, role: "editor" }],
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
              enabled: true,
            },
          }),
        );
        return id;
      };
      project = await addProject();
      otherProject = await addProject();
    });

    afterAll(async () => {
      await app?.close();
      if (workspaceId)
        await authDb.workspace.deleteMany({ where: { id: workspaceId } });
      await authDb.user.deleteMany({
        where: { id: { in: [...accounts.values()].map(({ id }) => id) } },
      });
    });

    it("uses explicit activation, evaluates required typed values, and keeps purchasing and sales independent", async () => {
      const category = await ok<{ id: string }>(
        call("POST", "/categories", {
          name: "Mandatory",
          parentId: null,
          sortOrder: 0,
        }),
      );
      const group = await ok<{ id: string }>(
        call("POST", "/attribute-groups", {
          code: "RELEASE",
          name: "Mandatory technical",
        }),
      );
      const definition = await ok<{ id: string }>(
        call("POST", "/attributes", {
          groupId: group.id,
          code: "CERTIFIED",
          name: "Certified",
          kind: "boolean",
        }),
      );
      const initialRules = await ok<{ version: number }>(
        call("GET", "/categories/" + category.id + "/attribute-rules"),
      );
      await ok(
        call("PUT", "/categories/" + category.id + "/attribute-rules", {
          version: initialRules.version,
          rules: [
            {
              definitionId: definition.id,
              required: true,
              inherit: true,
              sortOrder: 0,
            },
          ],
        }),
      );
      const draft = await create("MASTER-DRAFT", {
        categoryIds: [category.id],
        master: { salesEnabled: true, purchasingEnabled: false },
      });
      expect(draft.master).toMatchObject({
        lifecycle: "draft",
        releasedAt: null,
        condition: "unknown",
        purchasingEnabled: false,
        eligibility: {
          sale: "ARTICLE_NOT_OPERATIONAL",
          purchase: "ARTICLE_NOT_OPERATIONAL",
        },
      });
      expect(draft.attributeQuality).toBe("incomplete");
      const summary = await ok<{
        total: number;
        items: { id: string; attributeQuality: string }[];
      }>(
        call(
          "GET",
          "/articles?quality=incomplete&sort=attributeQuality&pageSize=1",
        ),
      );
      expect(summary).toMatchObject({
        total: 1,
        items: [{ id: draft.id, attributeQuality: "incomplete" }],
      });

      const legacy = await scoped(workspaceId, project, async (tx) => {
        const { id } = await tx.inventoryArticle.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId: project,
            sku: "MASTER-LEGACY",
            name: "Synthetic saleable historic article",
            unit: "piece",
          },
        });
        await tx.inventoryArticleCategory.create({
          data: {
            workspaceId,
            projectId: project,
            articleId: id,
            categoryId: category.id,
          },
        });
        return id;
      });
      const historic = await read(legacy);
      expect(historic).toMatchObject({
        attributeQuality: "incomplete",
        master: {
          lifecycle: "active",
          releasedAt: null,
          eligibility: { sale: null, stock: null },
        },
      });
      expect(
        (
          await edit(historic, {
            master: { internalNote: "Historic data can be edited." },
          })
        ).master.lifecycle,
      ).toBe("active");
      await fails(
        call("POST", "/articles/" + draft.id + "/positions", { location: "A" }),
        409,
        "ARTICLE_NOT_OPERATIONAL",
      );
      expect(await review(draft, "active")).toMatchObject({
        allowed: false,
        blockers: ["ARTICLE_ACTIVATION_QUALITY"],
      });
      await fails(change(draft, "active"), 409, "ARTICLE_ACTIVATION_QUALITY");
      const complete = await edit(draft, {
        name: "Works independently",
        attributes: [
          {
            definitionId: definition.id,
            value: { kind: "boolean", boolean: false },
          },
        ],
      });
      const active = await ok<Article>(change(complete, "active"));
      expect(active.master).toMatchObject({
        lifecycle: "active",
        releasedAt: expect.any(String),
        eligibility: { sale: null, purchase: "ARTICLE_PURCHASE_DISABLED" },
      });
      await fails(
        change(complete, "inactive"),
        409,
        "ARTICLE_VERSION_CONFLICT",
      );
      const discontinued = await ok<Article>(change(active, "discontinued"));
      expect(discontinued.master.eligibility).toEqual({
        sale: null,
        purchase: "ARTICLE_PURCHASE_DISABLED",
        stock: null,
      });
      const inactive = await ok<Article>(change(discontinued, "inactive"));
      expect(inactive.master.eligibility.sale).toBe("ARTICLE_NOT_OPERATIONAL");
      const reactivated = await ok<Article>(change(inactive, "active"));
      expect(reactivated.master.lifecycle).toBe("active");
    });

    it("separates service and no-stock types, blocks unsafe changes and preserves archived stock history", async () => {
      const service = await create("MASTER-SERVICE", {
        activate: true,
        master: { articleType: "service" },
      });
      expect(service.master).toMatchObject({
        articleType: "service",
        stockMode: "none",
        lifecycle: "active",
        eligibility: { sale: null, stock: "ARTICLE_STOCK_DISABLED" },
      });
      await fails(
        call("POST", "/articles/" + service.id + "/positions", {
          location: "A",
        }),
        409,
        "ARTICLE_STOCK_DISABLED",
      );
      await fails(
        call("POST", "/articles", {
          sku: "BAD-SERVICE",
          name: "Service",
          baseUnitCode: "piece",
          master: { articleType: "service", stockMode: "tracked" },
        }),
        409,
        "ARTICLE_TYPE_STOCK_MODE",
      );
      await fails(
        call("POST", "/articles", {
          sku: "BAD-SET",
          name: "Set",
          baseUnitCode: "piece",
          master: { articleType: "set" },
        }),
        400,
      );

      const tracked = await create("MASTER-STOCK", {
        activate: true,
        location: "A",
        master: { articleType: "packaging", stockMode: "tracked" },
      });
      const position = tracked.positions[0]!;
      const movement = (delta: number) =>
        call("POST", "/items/" + position.id + "/movements", {
          externalKey: randomUUID(),
          reason: "Synthetic status fixture",
          kind: "adjustment",
          delta,
        });
      await ok(movement(4));
      expect(await review(tracked, "archived")).toMatchObject({
        allowed: false,
        blockers: ["ARTICLE_LIFECYCLE_IMPACT"],
        impact: { positions: 1, nonzeroPositions: 1 },
      });
      await fails(change(tracked, "archived"), 409, "ARTICLE_LIFECYCLE_IMPACT");
      await fails(
        call("PATCH", "/articles/" + tracked.id, {
          version: tracked.version,
          master: { stockMode: "none" },
        }),
        409,
        "ARTICLE_STOCK_MODE_IN_USE",
      );
      await ok(movement(-4));
      const archived = await ok<Article>(change(tracked, "archived"));
      expect(archived.positions).toMatchObject([
        { id: position.id, onHand: 0 },
      ]);
      expect(archived.master.lifecycle).toBe("archived");
      await fails(movement(1), 409, "ARTICLE_NOT_OPERATIONAL");
      const restored = await ok<Article>(change(archived, "inactive"));
      expect(
        (await ok<Article>(change(restored, "active"))).master.lifecycle,
      ).toBe("active");
      const historicalCount = await scoped(workspaceId, project, (tx) =>
        tx.financeStockMovement.count({ where: { itemId: position.id } }),
      );
      expect(historicalCount).toBe(2);

      const untrackedGoods = await create("MASTER-UNTRACKED", {
        activate: true,
        master: { articleType: "stock", stockMode: "none" },
      });
      await fails(
        call("POST", "/articles/" + untrackedGoods.id + "/positions", {
          location: "A",
        }),
        409,
        "ARTICLE_STOCK_DISABLED",
      );
    });

    it("assigns shared tax classes without Finance, rejects foreign and retired classes and keeps references", async () => {
      const createTax = (code: string, projectId = project) =>
        ok<{ id: string; version: number }>(
          call(
            "POST",
            "/tax-classes",
            { code, name: "Test classification" },
            "owner",
            projectId,
          ),
        );
      const local = await createTax("std");
      const foreign = await createTax("std", otherProject);
      await fails(
        call("POST", "/tax-classes", { code: "STD", name: "Duplicate" }),
        409,
        "ERP_TAX_CLASS_CODE_CONFLICT",
      );
      await fails(
        call(
          "POST",
          "/tax-classes",
          { code: "EDITOR", name: "Editor" },
          "editor",
        ),
        403,
      );
      const article = await create("MASTER-TAX", {
        master: { taxClassId: local.id },
      });
      expect(article.master.taxClass).toMatchObject({
        id: local.id,
        code: "STD",
        active: true,
      });
      await fails(
        call("PATCH", "/articles/" + article.id, {
          version: article.version,
          master: { taxClassId: foreign.id },
        }),
        404,
      );
      await ok(
        call("PATCH", "/tax-classes/" + local.id, {
          version: local.version,
          active: false,
        }),
      );
      expect((await read(article.id)).master.taxClass?.active).toBe(false);
      await fails(
        call("POST", "/articles", {
          sku: "RETIRED-TAX",
          name: "Tax",
          baseUnitCode: "piece",
          master: { taxClassId: local.id },
        }),
        409,
        "ARTICLE_TAX_CLASS_INACTIVE",
      );
      expect(await ok(call("GET", "/tax-classes"))).toMatchObject({
        items: [{ id: local.id, active: false }],
      });
    });

    it("keeps notes private to detail, stores calendar days and preserves textual customs identifiers", async () => {
      expect(erpCountryCodes).toHaveLength(249);
      expect(
        calendarDay("Europe/Berlin", new Date("2026-03-28T23:30:00Z")),
      ).toBe("2026-03-29");
      const article = await create("MASTER-COMMERCIAL", {
        activate: true,
        master: {
          internalNote: "Synthetic private master note",
          condition: "refurbished",
          originCountry: "de",
          releaseDate: "2026-03-29",
          discontinueDate: "2028-07-01",
          customsCode: "00123456",
          customsSystem: "cn",
        },
      });
      expect(article.master).toMatchObject({
        lifecycle: "active",
        originCountry: "DE",
        condition: "refurbished",
        customsCode: "00123456",
        customsSystem: "CN",
        releaseDate: "2026-03-29",
        discontinueDate: "2028-07-01",
        internalNote: "Synthetic private master note",
        projectDay: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      });
      await fails(
        call("PATCH", "/articles/" + article.id, {
          version: article.version,
          master: { originCountry: "ZZ" },
        }),
        400,
      );
      await fails(
        call("PATCH", "/articles/" + article.id, {
          version: article.version,
          master: { discontinueDate: "2025-01-01" },
        }),
        400,
        "ARTICLE_MASTER_DATE_ORDER",
      );
      await fails(
        call("PATCH", "/articles/" + article.id, {
          version: article.version,
          master: { customsCode: null },
        }),
        400,
        "ARTICLE_CUSTOMS_CODE_REQUIRED",
      );
      const summary = await ok<{
        items: { id: string; master: Record<string, unknown> }[];
      }>(
        call(
          "GET",
          "/articles?originCountry=de&condition=refurbished&customsCode=00123456&releaseDate=2026-03-29&discontinueDate=2028-07-01&lifecycle=active",
        ),
      );
      expect(summary.items).toMatchObject([
        {
          id: article.id,
          master: { customsCode: "00123456", originCountry: "DE" },
        },
      ]);
      expect(summary.items[0]?.master).not.toHaveProperty("internalNote");
      expect(JSON.stringify(summary)).not.toContain(
        "Synthetic private master note",
      );
    });

    it("serializes successor chains and rejects self, foreign and concurrent circular links", async () => {
      const a = await create("MASTER-SUCCESSOR-A");
      const b = await create("MASTER-SUCCESSOR-B");
      const foreign = await create("MASTER-FOREIGN", {}, otherProject);
      const set = (from: Article, to: Article) =>
        call("PATCH", "/articles/" + from.id, {
          version: from.version,
          master: { successorArticleId: to.id },
        });
      await fails(set(a, a), 409, "ARTICLE_SUCCESSOR_CYCLE");
      await fails(set(a, foreign), 404);
      const race = await Promise.all([set(a, b), set(b, a)]);
      expect(race.map((response) => response.statusCode).sort()).toEqual([
        200, 409,
      ]);
      expect(
        race.find((response) => response.statusCode === 409)?.json(),
      ).toMatchObject({ error: { code: "ARTICLE_SUCCESSOR_CYCLE" } });
      const winner = race[0]?.statusCode === 200 ? a : b;
      const target = winner.id === a.id ? b : a;
      const saved = await read(winner.id);
      expect(saved.master).toMatchObject({
        successor: { id: target.id, sku: target.sku },
      });
      const archived = await ok<Article>(change(saved, "archived"));
      expect(archived.master).toMatchObject({
        lifecycle: "archived",
        successor: { id: target.id },
      });
    });
  },
);
