import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type {
  PriceListEdition,
  PriceListEditionPage,
  PublishPriceListEdition,
} from "../../../packages/schemas/src/purchasing-price-lists.ts";
import type { SourcePrice, sourcePricePage } from "../../../packages/schemas/src/purchasing.ts";
import type { z } from "zod";
import { makeAuth } from "../src/auth.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Purchasing price list editions",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let projectId: string;
    let siblingProject: string;
    const accounts = new Map<string, { id: string; cookie: string }>();

    function request(
      method: "GET" | "PATCH" | "POST" | "PUT",
      path: string,
      payload?: object,
      actor = "owner",
      project = projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${project}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          ...(accounts.has(actor) && { cookie: accounts.get(actor)!.cookie }),
        },
        ...(payload ? { payload } : {}),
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

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_PURCHASING: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      const grant = defaultEntitlements();
      setEntitlementsResolver((id) =>
        id === workspaceId
          ? {
              ...grant,
              modulesAllowed: new Set([...grant.modulesAllowed!, "purchasing"]),
              license: {
                ...grant.license!,
                modules: { ...grant.license!.modules, purchasing: "active" },
              },
            }
          : grant,
      );

      app = await buildServer();
      for (const [index, role] of ["owner", "editor", "viewer"].entries()) {
        const email = `ap02-price-list-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: {
            email,
            password,
            name: `Synthetic supplier price list ${role}`,
          },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.71.${index + 15}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const cookies = response.headers["set-cookie"];
        accounts.set(role, {
          id: user.id,
          cookie: (Array.isArray(cookies) ? cookies : [cookies])
            .map((value) => value!.split(";")[0])
            .join("; "),
        });
      }
      workspaceId = (
        await authDb.workspace.create({
          data: {
            name: "Synthetic purchasing price list organization",
            members: {
              create: [...accounts].map(([role, { id }]) => ({
                userId: id,
                role: role === "owner" ? "owner" : "viewer",
              })),
            },
          },
        })
      ).id;
      async function createProject(name: string) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name,
            members: {
              create: (["editor", "viewer"] as const).map((role) => ({
                userId: accounts.get(role)!.id,
                role,
              })),
            },
          },
        });
        await scoped(workspaceId, id, (tx) =>
          tx.projectModule.createMany({
            data: ["purchasing", "inventory"].map((moduleId) => ({
              workspaceId,
              projectId: id,
              moduleId,
              moduleVersion: "1.0.0",
              enabled: true,
            })),
          }),
        );
        return id;
      }
      projectId = await createProject("Price list pilot");
      siblingProject = await createProject("Other purchasing project");
    });

    afterAll(async () => {
      await app?.close();
      if (workspaceId)
        await authDb.workspace.deleteMany({ where: { id: workspaceId } });
      await authDb.user.deleteMany({
        where: { id: { in: [...accounts.values()].map(({ id }) => id) } },
      });
      setEntitlementsResolver();
      vi.unstubAllEnvs();
    });

    async function vendor(suffix: string, project = projectId) {
      const { id: supplierId } = await success<{ id: string }>(
        request(
          "POST",
          "/purchasing/suppliers",
          { partnerName: `Synthetic price list supplier ${suffix}` },
          "owner",
          project,
        ),
      );
      const base = `/purchasing/suppliers/${supplierId}`;
      async function entry(sku: string) {
        const { id: articleId } = await success<{ id: string }>(
          request(
            "POST",
            "/inventory/articles",
            {
              sku: `PL-${randomUUID().slice(0, 8)}`,
              name: `Synthetic price list article ${sku}`,
              baseUnitCode: "piece",
              activate: true,
            },
            "owner",
            project,
          ),
        );
        const { id: sourceId, version } = await success<{
          id: string;
          version: number;
        }>(
          request(
            "POST",
            `${base}/sources`,
            { articleId, supplierSku: sku },
            "owner",
            project,
          ),
        );
        return {
          sourceId,
          articleId,
          expectedSourceVersion: version,
          unitCode: "piece",
          net: "9.123456",
        };
      }
      return { list: `${base}/price-lists`, base, entry };
    }

    function publication(
      entries: PublishPriceListEdition["entries"],
    ): PublishPriceListEdition {
      return {
        requestId: randomUUID(),
        code: "CATALOG",
        name: "Electrical components",
        expectedRevision: null,
        currency: "EUR",
        validFrom: "2026-03-01",
        validUntil: "2026-12-31",
        entries,
      };
    }

    it("filters native price history before paging and retains edition and publication evidence", async () => {
      const supplier = await vendor("filtered history");
      const entry = await supplier.entry("FILTER");
      const { sourceId, articleId: _articleId, ...line } = entry;
      const source = `${supplier.base}/sources/${sourceId}`;
      const price = `${source}/prices`;
      const edition = await success<PriceListEdition>(request("POST", supplier.list, publication([
        { sourceId, ...line },
      ]), "editor"));
      const initial = edition.entries[0]!.price;
      const future = await success<SourcePrice>(request("POST", price, {
        requestId: randomUUID(),
        reason: "Agreed August change",
        version: initial.sourceVersion,
        currency: "EUR",
        unitCode: "piece",
        net: "11.3",
        validFrom: "2026-08-01",
        validUntil: "2026-08-15",
      }));
      const view = (asOf: string, status: string, page = 1) => success<z.output<typeof sourcePricePage>>(
        request("GET", `${price}?currency=EUR&unitCode=piece&asOf=${asOf}&status=${status}&page=${page}&pageSize=1`, undefined, "editor"),
      );
      expect(await view("2026-07-31", "current")).toMatchObject({
        total: 1,
        items: [{ id: initial.id, status: "current", priceList: {
          id: edition.id, code: edition.code, revision: 1,
        }, actorId: accounts.get("editor")!.id }],
      });
      expect(await view("2026-07-31", "future")).toMatchObject({
        total: 1,
        items: [{ id: future.id, status: "future", reason: "Agreed August change", actorId: accounts.get("owner")!.id }],
      });
      expect(await view("2026-08-15", "current")).toMatchObject({ items: [{ id: future.id }] });
      expect(await view("2026-08-16", "current")).toMatchObject({ total: 0, items: [] });
      expect(await view("2026-08-16", "historical", 3)).toMatchObject({ total: 2, items: [] });
      await failure(request("GET", `${price}?status=current`), 400);
      await failure(request("GET", `${price}?asOf=2026-08-01`, undefined, "viewer"), 403, "FORBIDDEN");
      await failure(request("GET", `${price}?asOf=2026-08-01`, undefined, "owner", siblingProject), 404, "NOT_FOUND");
      await success(request("PATCH", source, { version: future.sourceVersion, active: false }));
      expect(await view("2026-08-01", "current")).toMatchObject({ total: 0, items: [] });
      expect(await success(request("GET", `${price}/effective?asOf=2026-08-01&currency=EUR&unitCode=piece`))).toEqual({ price: null });
      expect(await success(request("GET", `${price}/${initial.id}`))).toMatchObject({ id: initial.id, net: initial.net });
    });

    it("serializes standalone publication replay without changing the prior effective revision", async () => {
      const supplier = await vendor("standalone replay");
      const entry = await supplier.entry("REPLAY");
      const path = `${supplier.base}/sources/${entry.sourceId}/prices`;
      const input = {
        requestId: randomUUID(),
        reason: "Supplier confirmed revised price",
        version: entry.expectedSourceVersion,
        currency: "EUR",
        unitCode: "piece",
        net: "10.20",
        validFrom: "2026-04-01",
      };
      const [left, right] = await Promise.all([
        success<SourcePrice>(request("POST", path, input, "editor")),
        success<SourcePrice>(request("POST", path, input, "editor")),
      ]);
      expect(left).toEqual(right);
      expect(await success<z.output<typeof sourcePricePage>>(request("GET", path))).toMatchObject({
        total: 1,
        sourceVersion: left.sourceVersion,
      });
      await failure(request("POST", path, { ...input, net: "10.21" }, "editor"), 409, "PRICE_PUBLICATION_REQUEST_CONFLICT");
      await failure(request("POST", path, input), 409, "PRICE_PUBLICATION_REQUEST_CONFLICT");
      await failure(request("POST", path, { ...input, requestId: randomUUID() }, "editor"), 409, "VERSION_CONFLICT");
      await failure(request("POST", path, { ...input, requestId: randomUUID() }, "viewer"), 403, "FORBIDDEN");
    });

    it("publishes exact native price revisions, retains omissions and pins historical editions", async () => {
      const supplier = await vendor("catalog");
      const [first, second] = [
        await supplier.entry("00042"),
        await supplier.entry("00043"),
      ];
      const input = publication([
        {
          sourceId: first.sourceId,
          expectedSourceVersion: first.expectedSourceVersion,
          unitCode: first.unitCode,
          net: first.net,
          conditions: {
            tiers: [{ minQuantity: "4", net: "8.123456" }],
            discountTiers: [{ minQuantity: "3", basisPoints: 2500 }],
          },
        },
        {
          sourceId: second.sourceId,
          expectedSourceVersion: second.expectedSourceVersion,
          unitCode: second.unitCode,
          net: second.net,
          conditions: {
            discountTiers: [{ minQuantity: "4", basisPoints: 500 }],
          },
        },
      ]);
      const initial = await success<PriceListEdition>(
        request("POST", supplier.list, input, "editor"),
      );
      expect(initial).toMatchObject({
        code: "CATALOG",
        revision: 1,
        validFrom: "2026-03-01",
        validUntil: "2026-12-31",
        entryCount: 2,
        entries: [
          {
            sourceId: first.sourceId,
            articleId: first.articleId,
            supplierSku: "00042",
            position: 1,
          },
          {
            sourceId: second.sourceId,
            articleId: second.articleId,
            supplierSku: "00043",
            position: 2,
          },
        ],
      });
      const firstPrice = initial.entries[0]!.price;
      const secondPrice = initial.entries[1]!.price;
      const firstPriceRoute = `${supplier.base}/sources/${first.sourceId}/prices`;
      const secondPriceRoute = `${supplier.base}/sources/${second.sourceId}/prices`;
      expect(
        await success<{ price: SourcePrice }>(
          request(
            "GET",
            `${firstPriceRoute}/effective?currency=EUR&unitCode=piece&asOf=2026-03-01&quantity=4`,
          ),
        ),
      ).toMatchObject({ price: { id: firstPrice.id, net: "8.123456" } });

      expect(
        await success<{ price: SourcePrice }>(
          request(
            "GET",
            `${secondPriceRoute}/effective?currency=EUR&unitCode=piece&asOf=2026-03-01&quantity=4`,
          ),
        ),
      ).toMatchObject({
        price: {
          id: secondPrice.id,
          net: "8.667283",
          appliedDiscountBasisPoints: 500,
        },
      });

      const changed = {
        ...input,
        requestId: randomUUID(),
        expectedRevision: 1,
        name: "Updated electrical price list",
        validFrom: "2026-04-01",
        validUntil: "2026-05-01",
        entries: [
          {
            sourceId: first.sourceId,
            expectedSourceVersion: firstPrice.sourceVersion,
            unitCode: "piece",
            net: "10.000001",
          },
        ],
      };
      const updated = await success<PriceListEdition>(
        request("POST", supplier.list, changed),
      );
      expect(updated).toMatchObject({ revision: 2, entryCount: 1 });
      expect(updated.entries[0]!.price.id).not.toBe(firstPrice.id);
      expect(
        (
          await success<{ price: SourcePrice }>(
            request(
              "GET",
              `${secondPriceRoute}/effective?currency=EUR&unitCode=piece&asOf=2026-08-01`,
            ),
          )
        ).price,
      ).toEqual(secondPrice);
      expect(
        await success<PriceListEdition>(
          request("POST", supplier.list, input, "editor"),
        ),
      ).toEqual(initial);
      expect(
        await success<PriceListEdition>(
          request("GET", `${supplier.list}/${initial.id}`),
        ),
      ).toEqual(initial);
      const page = await success<PriceListEditionPage>(
        request("GET", `${supplier.list}?code=catalog&pageSize=1`),
      );
      expect(page).toMatchObject({
        total: 2,
        items: [{ id: updated.id, revision: 2 }],
      });

      await failure(
        request("POST", supplier.list, { ...input, name: "Changed retry" }),
        409,
        "RETRY_CONFLICT",
      );
      await failure(
        request("POST", supplier.list, { ...changed, requestId: randomUUID() }),
        409,
        "PRICE_LIST_REVISION_CONFLICT",
      );
      await failure(
        request("POST", supplier.list, {
          ...changed,
          expectedRevision: 2,
          requestId: randomUUID(),
          currency: "USD",
        }),
        409,
        "PRICE_LIST_CURRENCY_CONFLICT",
      );
    });

    it("serializes concurrent publications and replays one request only once", async () => {
      const supplier = await vendor("concurrent");
      const { sourceId, expectedSourceVersion, unitCode, net } =
        await supplier.entry("CAS-A");
      const input = publication([
        { sourceId, expectedSourceVersion, unitCode, net },
      ]);
      const first = await Promise.all([
        success<PriceListEdition>(request("POST", supplier.list, input)),
        success<PriceListEdition>(request("POST", supplier.list, input)),
      ]);
      expect(first[0]).toEqual(first[1]);
      const previous = first[0].entries[0]!.price;
      const changed = {
        ...input,
        requestId: randomUUID(),
        expectedRevision: 1,
        entries: [
          {
            sourceId,
            expectedSourceVersion: previous.sourceVersion,
            unitCode,
            net: "12",
          },
        ],
      };
      const next = await Promise.all([
        request("POST", supplier.list, changed),
        request("POST", supplier.list, { ...changed, requestId: randomUUID() }),
      ]);
      expect(next.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      const loser = next.find(({ statusCode }) => statusCode === 409)!;
      expect(loser.json()).toMatchObject({
        error: { code: "PRICE_LIST_REVISION_CONFLICT" },
      });
      const result = await success<PriceListEditionPage>(
        request("GET", supplier.list),
      );
      expect(result.total).toBe(2);
      const prices = await success<{ total: number }>(
        request("GET", `${supplier.base}/sources/${sourceId}/prices`),
      );
      expect(prices.total).toBe(2);
    });

    it("rolls back every price and the edition on an invalid later line", async () => {
      const supplier = await vendor("transaction");
      const first = await supplier.entry("ROLLBACK-A");
      const second = await supplier.entry("ROLLBACK-B");
      const entries = [
        {
          sourceId: first.sourceId,
          expectedSourceVersion: first.expectedSourceVersion,
          unitCode: first.unitCode,
          net: first.net,
        },
        {
          sourceId: second.sourceId,
          expectedSourceVersion: second.expectedSourceVersion,
          unitCode: "invalid-unit",
          net: second.net,
        },
      ];
      const input = publication(entries);
      await failure(
        request("POST", supplier.list, input),
        409,
        "INVENTORY_UNIT_INCOMPATIBLE",
      );
      expect(
        await success<PriceListEditionPage>(request("GET", supplier.list)),
      ).toMatchObject({ total: 0 });
      const firstPrices = `${supplier.base}/sources/${first.sourceId}/prices`;
      expect(
        await success<{ total: number; sourceVersion: number }>(
          request("GET", firstPrices),
        ),
      ).toEqual({
        items: [],
        total: 0,
        page: 1,
        pageSize: 30,
        sourceVersion: first.expectedSourceVersion,
      });
      const fixed = {
        ...input,
        entries: [entries[0]!, { ...entries[1]!, unitCode: "piece" }],
      };
      const published = await success<PriceListEdition>(
        request("POST", supplier.list, fixed),
      );
      expect(published).toMatchObject({ revision: 1, entryCount: 2 });
    });

    it("enforces supplier scope, project access and current price and Inventory roles", async () => {
      const supplier = await vendor("scoped");
      const other = await vendor("other");
      const foreign = await vendor("foreign", siblingProject);
      const source = await supplier.entry("SCOPED-A");
      const { sourceId, expectedSourceVersion, unitCode, net } = source;
      const input = publication([
        { sourceId, expectedSourceVersion, unitCode, net },
      ]);
      const edition = await success<PriceListEdition>(
        request("POST", supplier.list, input),
      );
      const detail = `${supplier.list}/${edition.id}`;
      await failure(request("GET", supplier.list, undefined, "viewer"), 403);
      await failure(request("GET", detail, undefined, "viewer"), 403);
      await failure(request("POST", supplier.list, input, "viewer"), 403);
      await failure(request("GET", detail, undefined, "anonymous"), 401);
      await failure(
        request("GET", `${other.list}/${edition.id}`),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("GET", supplier.list, undefined, "owner", siblingProject),
        404,
        "NOT_FOUND",
      );
      const foreignSources = [
        await other.entry("OTHER-SUPPLIER"),
        await foreign.entry("OTHER-PROJECT"),
      ];
      for (const [index, foreignSource] of foreignSources.entries()) {
        const input = {
          ...publication([
            {
              sourceId: foreignSource.sourceId,
              expectedSourceVersion,
              unitCode,
              net,
            },
          ]),
          code: `SCOPE-NEG-${index}`,
        };
        await failure(request("POST", supplier.list, input), 404, "NOT_FOUND");
      }

      await success(request("PUT", "/modules/inventory", { enabled: false }));
      try {
        await failure(request("GET", supplier.list), 404, "MODULE_DISABLED");
        await failure(request("GET", detail), 404, "MODULE_DISABLED");
        await failure(
          request("POST", supplier.list, input),
          404,
          "MODULE_DISABLED",
        );
      } finally {
        await success(request("PUT", "/modules/inventory", { enabled: true }));
      }
    });
  },
);
