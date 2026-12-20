import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { erpCountryCodes } from "../../../packages/module-contracts/src/countries.ts";
import { makeAuth } from "../src/auth.ts";
import { calendarDay } from "../src/modules/inventory/article-master.ts";
import { buildServer } from "../src/server.ts";
import type { BomView } from "../../../packages/schemas/src/inventory-bundles.ts";
import { applyStockDelta } from "../src/modules/inventory/contract.ts";
import { setAvailabilityContract } from "../src/modules/inventory/bundles.ts";
import { resolveTaxClassRate } from "../src/modules/inventory/tax-class-rates.ts";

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

    it("versions and derives BOMs for concrete stock including variants using exact units by location", async () => {
      const taxonomy = await ok<Article>(
        call("POST", "/attribute-groups", { code: "BOM", name: "BOM fixture" }),
      );
      const axis = await ok<Article>(
        call("POST", "/attributes", {
          code: "BOM_COLOR",
          name: "BOM color",
          groupId: taxonomy.id,
          kind: "single",
          variantAxis: true,
        }),
      );
      const option = await ok<Article>(
        call("POST", `/attributes/${axis.id}/options`, {
          code: "BLUE",
          name: "Blue",
        }),
      );
      const { group } = await ok<{ group: Article }>(
        call("POST", "/variant-groups", {
          code: "BOM-VARIANT",
          name: "BOM variant",
          baseUnitCode: "piece",
          axisIds: [axis.id],
        }),
      );
      const { variants } = await ok<{ variants: { articleId: string }[] }>(
        call("POST", `/variant-groups/${group.id}/apply`, {
          version: group.version,
          activate: true,
          variants: [{ sku: "BOM-BLUE", optionIds: [option.id] }],
        }),
      );
      const childId = variants[0]!.articleId;
      const inA = await ok<Article>(
        call("POST", `/articles/${childId}/positions`, { location: "BOM-A" }),
      );
      await ok(
        call("POST", `/articles/${childId}/positions`, { location: "BOM-B" }),
      );
      const pack = await create("BOM-PACK", {
        activate: true,
        location: "BOM-A",
        master: { articleType: "packaging", salesEnabled: false },
      });
      await edit(pack, {
        units: [
          {
            unitCode: "carton",
            roles: ["packaging"],
            numerator: "4",
            denominator: "1",
          },
        ],
      });
      const directMove = (itemId: string, delta: number) =>
        call("POST", `/items/${itemId}/movements`, {
          externalKey: randomUUID(),
          reason: "Synthetic BOM stock",
          kind: "adjustment",
          delta,
        });
      await ok(directMove(inA.positions[0]!.id, 12));
      await ok(directMove(pack.positions[0]!.id, 10));
      const bundle = await create("BOM-SET", {
        master: { articleType: "bundle" },
      });
      const path = `/articles/${bundle.id}/bom`;
      expect(bundle).toMatchObject({
        positions: [],
        master: {
          lifecycle: "draft",
          stockMode: "none",
          purchasingEnabled: false,
        },
      });
      await fails(
        change(bundle, "active"),
        409,
        "INVENTORY_BOM_NO_ACTIVE_VERSION",
      );
      await fails(
        call("POST", `/articles/${bundle.id}/positions`, { location: "BOM-A" }),
        409,
      );
      const component = (
        articleId: string,
        quantity = "2",
        unitCode = "piece",
      ) => ({ articleId, quantity, unitCode, note: null });
      const draft = (components: object[], version?: number) => ({
        components,
        description: "Synthetic kit",
        validUntil: null,
        version,
      });
      await fails(
        call("PUT", path, draft([component(bundle.id)])),
        422,
        "INVENTORY_BOM_SELF_REFERENCE",
      );
      await fails(
        call("PUT", path, draft([component(childId), component(childId)])),
        422,
        "INVENTORY_BOM_DUPLICATE_COMPONENT",
      );
      await fails(
        call("PUT", path, draft([component(group.id)])),
        404,
        "INVENTORY_BOM_COMPONENT_NOT_FOUND",
      );
      await fails(
        call("PUT", path, draft([component(childId, "0")])),
        422,
        "INVENTORY_BOM_COMPONENT_QUANTITY",
      );
      await fails(
        call("PUT", path, draft([component(childId, "1", "kg")])),
        400,
        "INVENTORY_UNIT_INCOMPATIBLE",
      );
      await fails(
        call("PUT", path, draft([component(pack.id, "0.125", "carton")])),
        422,
        "INVENTORY_BOM_COMPONENT_QUANTITY",
      );
      const nested = await create("BOM-NESTED", {
        master: { articleType: "bundle" },
      });
      await fails(
        call("PUT", path, draft([component(nested.id)])),
        409,
        "INVENTORY_BOM_COMPONENT_INELIGIBLE",
      );
      await fails(
        call(
          "PUT",
          `/articles/${nested.id}/bom`,
          draft([component(bundle.id)]),
        ),
        409,
        "INVENTORY_BOM_COMPONENT_INELIGIBLE",
      );
      const foreign = await create(
        "BOM-FOREIGN",
        { activate: true },
        otherProject,
      );
      await fails(
        call("PUT", path, draft([component(foreign.id)])),
        404,
        "INVENTORY_BOM_COMPONENT_NOT_FOUND",
      );
      await fails(
        call("GET", path, undefined, "owner", otherProject),
        404,
        "NOT_FOUND",
      );
      const firstDraft = await ok<BomView>(
        call(
          "PUT",
          path,
          draft([component(pack.id, "0.5", "carton"), component(childId)]),
        ),
      );
      const first = firstDraft.versions[0]!;
      expect(
        first.components.map(({ quantityPerSet }) => quantityPerSet),
      ).toEqual([2, 2]);
      const edited = await ok<BomView>(
        call(
          "PUT",
          path,
          draft(
            [component(childId), component(pack.id, "0.5", "carton")],
            first.revision,
          ),
        ),
      );
      expect(edited.versions[0]!.components[1]!.id).toBe(
        first.components[0]!.id,
      );
      await fails(
        call("POST", path + "/activate", { version: first.revision }),
        409,
        "INVENTORY_BOM_REVISION_CONFLICT",
      );
      const revision = edited.versions[0]!.revision;
      const active = await ok<BomView>(
        call("POST", path + "/activate", { version: revision }),
      );
      expect(
        (
          await ok<BomView>(
            call("POST", path + "/activate", { version: revision }),
          )
        ).activeVersionId,
      ).toBe(active.activeVersionId);
      const saleReady = await ok<Article>(change(bundle, "active"));
      expect(saleReady.master.lifecycle).toBe("active");
      const scope = {
        workspaceId,
        projectId: project,
        userId: accounts.get("owner")!.id,
        role: "owner",
      } as const;
      await scoped(workspaceId, project, (tx) =>
        applyStockDelta(tx, scope, {
          itemId: pack.positions[0]!.id,
          externalKey: randomUUID(),
          requestHash: randomUUID(),
          kind: "reservation",
          delta: 0,
          reservedDelta: 3,
          reason: "Synthetic BOM reservation",
        }),
      );
      const overview = await ok<BomView>(call("GET", path + "?location=BOM-A"));
      expect(overview.availability).toMatchObject({
        quantity: 3,
        limitingArticleIds: [pack.id],
        components: [
          {
            articleId: childId,
            onHand: 12,
            reserved: 0,
            available: 12,
            possibleSets: 6,
          },
          {
            articleId: pack.id,
            onHand: 10,
            reserved: 3,
            available: 7,
            possibleSets: 3,
          },
        ],
      });
      expect(overview.cost).toMatchObject({
        status: "incomplete",
        total: null,
        missingArticleIds: [childId, pack.id],
      });
      const split = await ok<BomView>(call("GET", path + "?location=BOM-B"));
      expect(split.availability).toMatchObject({
        quantity: 0,
        components: [
          { articleId: childId },
          { articleId: pack.id, itemId: null },
        ],
      });
      const projection = await scoped(workspaceId, project, (tx) =>
        setAvailabilityContract(tx, scope, bundle.id, "BOM-A"),
      );
      expect(projection).toMatchObject({
        version: 1,
        sku: bundle.sku,
        location: "BOM-A",
        availability: { quantity: 3 },
      });
      expect(projection.stockRevisions).toHaveLength(2);
      expect(
        await ok(
          call(
            "GET",
            "/articles?articleType=bundle&bundleStatus=active&sort=bundleAvailable&location=BOM-A",
          ),
        ),
      ).toMatchObject({
        items: [
          {
            id: bundle.id,
            onHand: 0,
            reserved: 0,
            bundleSummary: {
              componentCount: 2,
              available: 3,
              missingComponents: 0,
            },
          },
        ],
      });
      expect(
        await ok(
          call("GET", "/articles?bundleMissingComponents=true&location=BOM-B"),
        ),
      ).toMatchObject({
        items: [
          {
            id: bundle.id,
            bundleSummary: { available: 0, missingComponents: 2 },
          },
        ],
      });
      expect(
        await ok(call("GET", `/articles/${childId}/bom-usage`)),
      ).toMatchObject({ items: [{ articleId: bundle.id, version: 1 }] });
      await fails(
        change(await read(childId), "inactive"),
        409,
        "INVENTORY_BOM_COMPONENT_IN_USE",
      );
      const replacement = await ok<BomView>(
        call("PUT", path, draft([component(childId, "3")])),
      );
      expect(replacement.versions[0]!.revision).toBeGreaterThan(revision);
      const second = await ok<BomView>(
        call("POST", path + "/activate", {
          version: replacement.versions[0]!.revision,
        }),
      );
      expect(
        second.versions.map(({ version, status }) => ({ version, status })),
      ).toEqual([
        { version: 2, status: "active" },
        { version: 1, status: "historical" },
      ]);
      expect(second.versions[1]!.components).toEqual(
        overview.versions[0]!.components,
      );
      expect(await ok(call("GET", `/articles/${pack.id}/bom-usage`))).toEqual({
        items: [],
      });
      const changes = await scoped(workspaceId, project, (tx) =>
        tx.domainEvent.findMany({
          where: {
            projectId: project,
            type: "inventory.bundle.component_stock_changed",
            subjectId: pack.id,
          },
        }),
      );
      expect(changes).toHaveLength(1);
    });

    it("retains the Inventory permission policy for BOM reads, drafts and activation", async () => {
      const bundle = await create("BOM-VIEWER", {
        master: { articleType: "bundle" },
      });
      const path = `/articles/${bundle.id}/bom`;
      expect(
        await ok<BomView>(call("GET", path, undefined, "editor")),
      ).toMatchObject({ versions: [] });
      const membership = {
        projectId: project,
        userId: accounts.get("editor")!.id,
      };
      await authDb.projectMember.updateMany({
        where: membership,
        data: { role: "viewer" },
      });
      try {
        await fails(call("GET", path, undefined, "editor"), 403, "FORBIDDEN");
        await fails(
          call(
            "PUT",
            path,
            {
              description: null,
              validUntil: null,
              components: [
                {
                  articleId: bundle.id,
                  unitCode: "piece",
                  quantity: "1",
                  note: null,
                },
              ],
            },
            "editor",
          ),
          403,
        );
        await fails(
          call("POST", `${path}/activate`, { version: 1 }, "editor"),
          403,
        );
      } finally {
        await authDb.projectMember.updateMany({
          where: membership,
          data: { role: "editor" },
        });
      }
    });

    it.skipIf(!process.env.ORBIT_AP016A_BENCHMARK_OUTPUT)(
      "measures filtered and sorted bundle availability over multiple pages",
      async () => {
        const projectId = otherProject;
        const positions = [];
        const requirements = [];
        for (let index = 0; index < 3; index++) {
          const article = await create(
            `BOM-BENCH-C-${index}`,
            { activate: true, location: "BOM-BENCH" },
            projectId,
          );
          positions.push(article.positions[0]!.id);
          requirements.push({
            articleId: article.id,
            quantity: String(index + 1),
            unitCode: "piece",
            note: null,
          });
        }
        for (const [index, item] of positions.entries()) {
          await ok(
            call(
              "POST",
              `/items/${item}/movements`,
              {
                externalKey: randomUUID(),
                reason: "Synthetic BOM benchmark",
                kind: "adjustment",
                delta: 100 * (index + 1),
              },
              "owner",
              projectId,
            ),
          );
        }
        const count = 64;
        for (let index = 0; index < count; index++) {
          const article = await create(
            `BOM-BENCH-SET-${index}`,
            { master: { articleType: "bundle" } },
            projectId,
          );
          const path = `/articles/${article.id}/bom`;
          const draft = await ok<BomView>(
            call(
              "PUT",
              path,
              { description: null, validUntil: null, components: requirements },
              "owner",
              projectId,
            ),
          );
          await ok(
            call(
              "POST",
              path + "/activate",
              { version: draft.versions[0]!.revision },
              "owner",
              projectId,
            ),
          );
        }
        const times: number[] = [];
        const expected = new Set<string>();
        for (let iteration = 0; iteration < 3; iteration++) {
          const seen = new Set<string>();
          for (let page = 1; page <= 4; page++) {
            const before = performance.now();
            const result = await ok<{
              total: number;
              items: { id: string; bundleSummary: { available: number } }[];
            }>(
              call(
                "GET",
                `/articles?q=BOM-BENCH-SET&location=BOM-BENCH&bundleStatus=active&sort=bundleAvailable&pageSize=16&page=${page}`,
                undefined,
                "owner",
                projectId,
              ),
            );
            times.push(performance.now() - before);
            expect(result.total).toBe(count);
            for (const item of result.items) {
              expect(item.bundleSummary.available).toBe(100);
              seen.add(item.id);
              if (!iteration) expected.add(item.id);
            }
          }
          expect(seen).toEqual(expected);
          expect(seen.size).toBe(count);
        }
        times.sort((a, b) => a - b);
        writeFileSync(
          process.env.ORBIT_AP016A_BENCHMARK_OUTPUT!,
          JSON.stringify(
            {
              sets: count,
              sharedComponents: requirements.length,
              pageSize: 16,
              samples: times.length,
              medianMs: (times[5]! + times[6]!) / 2,
              maxMs: times.at(-1),
            },
            null,
            2,
          ) + "\n",
        );
      },
      60_000,
    );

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

    it("creates a contextual Sales selection through the native Inventory endpoint and still enforces Inventory write access", async () => {
      const row = {
        sku: "AP08-CONTEXTUAL-STOCK",
        name: "Synthetic contextual stock",
        baseUnitCode: "piece",
        activate: true,
        location: "AP08 rack",
        master: { articleType: "stock", stockMode: "tracked" },
      };
      const created = await ok<Article>(
        call("POST", "/articles", row, "editor"),
      );
      expect(created).toMatchObject({
        sku: row.sku,
        master: { lifecycle: "active", eligibility: { sale: null } },
        positions: [
          { id: expect.any(String), location: row.location, onHand: 0 },
        ],
      });
      expect(created.positions[0]?.id).not.toBe(created.id);
      const service = await ok<Article>(
        call(
          "POST",
          "/articles",
          {
            sku: "AP08-CONTEXTUAL-SERVICE",
            name: "Synthetic contextual service",
            baseUnitCode: "h",
            activate: true,
            master: { articleType: "service", stockMode: "none" },
          },
          "editor",
        ),
      );
      expect(service).toMatchObject({
        master: { lifecycle: "active", eligibility: { sale: null } },
        positions: [],
      });

      const membership = {
        projectId: project,
        userId: accounts.get("editor")!.id,
        moduleId: "inventory",
      };
      await authDb.projectMemberModuleRole.create({
        data: { workspaceId, ...membership, role: "none" },
      });
      try {
        const denied = { ...row, sku: "AP08-DENIED-STOCK" };
        await fails(
          call("POST", "/articles", denied, "editor"),
          404,
          "MODULE_NOT_AVAILABLE",
        );
        expect(
          await scoped(workspaceId, project, (tx) =>
            tx.inventoryArticle.count({
              where: { workspaceId, projectId: project, sku: denied.sku },
            }),
          ),
        ).toBe(0);
      } finally {
        await authDb.projectMemberModuleRole.delete({
          where: { projectId_userId_moduleId: membership },
        });
      }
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
        items: expect.arrayContaining([expect.objectContaining({ id: local.id, active: false })]),
      });
    });

    it("provisions country VAT rates once and requires choosing an ambiguous reduction", async () => {
      type TaxClass = { id: string; version: number; managedKind: string | null };
      type Rate = { id: string; countryCode: string; basisPoints: number; effectiveFrom: string };
      const directory = await ok<{ items: TaxClass[] }>(call("GET", "/tax-classes", undefined, "editor"));
      const standard = directory.items.find(({ managedKind }) => managedKind === "standard")!;
      const reduced = directory.items.find(({ managedKind }) => managedKind === "reduced")!;
      expect(standard).toBeDefined();
      expect(reduced).toBeDefined();
      expect(await ok(call("GET", "/tax-classes"))).toEqual(directory);
      const standardRates = await ok<{ items: Rate[] }>(call("GET", `/tax-classes/${standard.id}/rates`));
      expect(standardRates.items).toHaveLength(30);
      expect(standardRates.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ countryCode: "DE", basisPoints: 1900 }),
        expect.objectContaining({ countryCode: "AT", basisPoints: 2000 }),
        expect.objectContaining({ countryCode: "CH", basisPoints: 810 }),
        expect.objectContaining({ countryCode: "GB", basisPoints: 2000 }),
        expect.objectContaining({ countryCode: "NO", basisPoints: 2500 }),
      ]));
      const route = `/tax-classes/${reduced.id}/rates`;
      const { items, references } = await ok<{ items: Rate[]; references: {
        countryCode: string;
        candidates: { basisPoints: number; category: string; sourceUrl: string }[];
      }[] }>(call("GET", route));
      expect(items.some(({ countryCode }) => countryCode === "AT")).toBe(false);
      const at = references.find(({ countryCode }) => countryCode === "AT")!;
      expect(at.candidates.filter(({ category }) => category === "reduced").map(({ basisPoints }) => basisPoints)).toEqual([1000, 1300]);
      const first = { countryCode: "AT", basisPoints: 1000, effectiveFrom: "2027-01-01",
        version: reduced.version, sourceUrl: at.candidates[1]!.sourceUrl };
      await fails(call("POST", route, first, "editor"), 403);
      await fails(call("POST", route, { ...first, sourceUrl: "https://example.invalid/false-source" }), 422, "ERP_TAX_CLASS_RATE_SOURCE_INVALID");
      const recorded = await ok<{ version: number; item: Rate }>(call("POST", route, first));
      await fails(call("POST", route, { ...first, version: recorded.version }), 409, "ERP_TAX_CLASS_RATE_DATE_CONFLICT");
      const next = { ...first, basisPoints: 1300, effectiveFrom: "2027-07-01" };
      await fails(call("POST", route, next), 409, "ERP_TAX_CLASS_VERSION_CONFLICT");
      const changed = await ok<{ version: number; item: Rate }>(call("POST", route, { ...next, version: recorded.version }));
      const resolve = (on: string, projectId = project) => scoped(workspaceId, projectId, (tx) =>
        resolveTaxClassRate(tx, { workspaceId, projectId }, { taxClassId: reduced.id, countryCode: "AT", on }),
      );
      expect(await resolve("2026-12-31")).toBeNull();
      expect(await resolve("2027-06-30")).toMatchObject({ rateId: recorded.item.id, basisPoints: 1000 });
      expect(await resolve("2027-07-01")).toMatchObject({ rateId: changed.item.id, basisPoints: 1300 });
      expect(await resolve("2027-07-01", otherProject)).toBeNull();
      await fails(call("GET", route, undefined, "owner", otherProject), 404);
      await fails(call("PATCH", `/tax-classes/${reduced.id}`, { version: changed.version, active: false }), 409, "ERP_TAX_CLASS_BUILTIN_REQUIRED");
    });

    it("keeps reference, recorded and project dates separate and never carries an expired official rate forward", async () => {
      const cls = await ok<{ id: string; version: number }>(
        call("POST", "/tax-classes", { code: "CH-HISTORY", name: "Swiss history" }),
      );
      const route = `/tax-classes/${cls.id}/rates`;
      const sourceUrl = "https://www.estv.admin.ch/en/development-swiss-vat-rates";
      const historical = {
        version: cls.version,
        countryCode: "CH",
        basisPoints: 770,
        effectiveFrom: "2019-01-01",
        sourceUrl,
      };
      await fails(
        call("POST", route, { ...historical, effectiveFrom: "2024-01-01" }),
        422,
        "ERP_TAX_CLASS_RATE_SOURCE_INVALID",
      );
      const registered = await ok<{ version: number; item: unknown }>(call("POST", route, historical));
      expect(registered.item).toMatchObject({
        effectiveFrom: "2019-01-01",
        statutoryEffectiveFrom: "2018-01-01",
        sourceCheckedOn: "2026-12-20",
        recordedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        validUntilExclusive: "2024-01-01",
      });
      const resolve = (on: string) => scoped(workspaceId, project, (tx) =>
        resolveTaxClassRate(tx, { workspaceId, projectId: project }, {
          taxClassId: cls.id, countryCode: "CH", on,
        }),
      );
      expect(await resolve("2018-12-31")).toBeNull();
      expect(await resolve("2023-12-31")).toMatchObject({ basisPoints: 770 });
      expect(await resolve("2024-01-01")).toBeNull();
      await ok(call("POST", route, {
        version: registered.version,
        countryCode: "CH",
        basisPoints: 810,
        effectiveFrom: "2027-01-01",
      }));
      expect(await resolve("2026-12-31")).toBeNull();
      expect(await resolve("2027-01-01")).toMatchObject({ basisPoints: 810 });
      await scoped(workspaceId, project, (tx) => tx.erpTaxClassRate.create({
        data: {
          workspaceId, projectId: project, id: randomUUID(), taxClassId: cls.id,
          countryCode: "CH", basisPoints: 770, effectiveFrom: new Date("2028-01-01"),
          sourceUrl: "https://example.invalid/retired-official-reference",
          sourceCheckedOn: new Date("2026-12-20"),
        },
      }));
      expect(await resolve("2028-01-01")).toBeNull();
      const directory = await ok<{ items: unknown[] }>(call("GET", route));
      expect(directory.items).toMatchObject([
        { effectiveFrom: "2028-01-01", sourceRecognized: false },
        { effectiveFrom: "2027-01-01", statutoryEffectiveFrom: null, sourceCheckedOn: null, validUntilExclusive: "2028-01-01" },
        { effectiveFrom: "2019-01-01", statutoryEffectiveFrom: "2018-01-01", validUntilExclusive: "2024-01-01" },
      ]);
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
