import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type {
  PriceListEdition,
  PriceListEditionPage,
  PublishPriceListEdition,
} from "../../../packages/schemas/src/purchasing-price-lists.ts";
import type {
  PriceChangeDetail,
  PriceChangePreview,
  PriceChangeSummary,
} from "../../../packages/schemas/src/price-changes.ts";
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
    let scenarioIp = 0;
    beforeEach(() => { scenarioIp++; });

    function request(
      method: "GET" | "PATCH" | "POST" | "PUT",
      path: string,
      payload?: object,
      actor = "owner",
      project = projectId,
    ) {
      return app.inject({
        method,
        remoteAddress: `198.18.74.${scenarioIp}`,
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

    const changes = "/purchasing/price-changes";

    it("filters, stages and publishes three scoped source price increases with replay", async () => {
      const supplier = await vendor("bulk purchase");
      const entries = await Promise.all(["PX-1", "PX-2", "PX-3"].map(supplier.entry));
      const initial = await success<PriceListEdition>(request("POST", supplier.list, publication(
        entries.map(({ articleId: _articleId, ...entry }, index) => ({ ...entry, net: String((index + 1) * 10) })),
      )));
      const query = { q: "PX-", asOf: "2026-03-10", status: "current", listCode: "CATALOG" };
      const catalog = changes + "/catalog?" + new URLSearchParams({ ...query, pageSize: "2" });
      expect(await success(request("GET", catalog, undefined, "editor"))).toMatchObject({
        total: 3, items: [{ price: { priceList: { id: initial.id } } }, { price: { priceList: { id: initial.id } } }],
      });
      await failure(request("GET", catalog, undefined, "viewer"), 403);
      await failure(request("GET", catalog, undefined, "anonymous"), 401);
      const input = {
        kind: "bulk",
        selection: { kind: "query", query },
        operation: { amount: { kind: "percent", basisPoints: 1000 }, rounding: "currency" },
      };
      const submitted = await success<PriceChangePreview>(request("POST", changes + "/preview", { input }, "editor"));
      expect(submitted).toMatchObject({ stageable: true, errors: [] });
      expect(submitted.rows.map(({ after }) => after).sort()).toEqual(["11.000000", "22.000000", "33.000000"]);
      const stage = { input, fingerprint: submitted.fingerprint, requestId: randomUUID(), reason: "Synthetic approved purchase bulk" };
      const staged = await success<PriceChangeDetail>(request("POST", changes + "/stage", stage, "editor"));
      expect((await success<PriceChangeDetail>(request("POST", changes + "/stage", stage, "editor"))).id).toBe(staged.id);
      const decision = { fingerprint: staged.fingerprint, decision: "approve", reason: "Reviewed EUR prices" };
      await failure(request("POST", `${changes}/${staged.id}/decision`, decision, "editor"), 403);
      await failure(request("GET", `${changes}/${staged.id}`, undefined, "owner", siblingProject), 404);
      const approved = await success<PriceChangeDetail>(request("POST", `${changes}/${staged.id}/decision`, decision));
      const run = { fingerprint: approved.fingerprint, expectedVersion: approved.version, requestId: randomUUID() };
      await failure(request("POST", `${changes}/${staged.id}/run`, run, "editor"), 403);
      const completed = await success<PriceChangeSummary>(request("POST", `${changes}/${staged.id}/run`, run));
      expect(completed).toMatchObject({ phase: "completed", cursor: 3 });
      expect(await success(request("POST", `${changes}/${staged.id}/run`, run))).toEqual(completed);
      for (const [index, item] of entries.entries()) {
        expect(await success(request("GET", `${supplier.base}/sources/${item.sourceId}/prices?asOf=2026-03-10`))).toMatchObject({
          total: 2,
          items: [
            { net: `${(index + 1) * 11}.000000`, reason: stage.reason },
            { net: `${(index + 1) * 10}.000000`, id: initial.entries[index]!.price.id },
          ],
        });
      }
    });

    it("keeps a staged edition atomic when a native source revision wins the race", async () => {
      const supplier = await vendor("stale bulk");
      const entries = await Promise.all(["PX-STALE-1", "PX-STALE-2"].map(supplier.entry));
      const initial = await success<PriceListEdition>(request("POST", supplier.list, publication(
        entries.map(({ articleId: _articleId, ...entry }) => entry),
      )));
      const input = {
        kind: "bulk",
        selection: { kind: "ids", asOf: "2026-03-10", ids: initial.entries.map(({ price }) => price.id) },
        operation: {
          amount: { kind: "fixed", net: "12" },
          edition: { code: initial.code, name: initial.name },
        },
      };
      const preview = await success<PriceChangePreview>(request("POST", changes + "/preview", { input }, "editor"));
      const staged = await success<PriceChangeDetail>(request("POST", changes + "/stage", {
        input, fingerprint: preview.fingerprint, requestId: randomUUID(), reason: "Synthetic concurrent edition",
      }, "editor"));
      const target = `${changes}/${staged.id}`;
      const approved = await success<PriceChangeDetail>(request("POST", target + "/decision", {
        fingerprint: staged.fingerprint, decision: "approve", reason: "Compared with synthetic agreement",
      }));
      const [first, second] = initial.entries;
      const winning = `${supplier.base}/sources/${second!.sourceId}/prices`;
      await success(request("POST", winning, {
        version: second!.price.sourceVersion, currency: "EUR", net: "13", unitCode: "piece", validFrom: "2026-03-01",
      }));
      const run = { fingerprint: approved.fingerprint, expectedVersion: approved.version, requestId: randomUUID() };
      const blocked = await success<PriceChangeSummary>(request("POST", target + "/run", run));
      expect(blocked).toMatchObject({ phase: "blocked", error: "PRICE_CHANGE_STALE", cursor: 0 });
      expect(await success(request("POST", target + "/run", run))).toEqual(blocked);
      const unchanged = `${supplier.base}/sources/${first!.sourceId}/prices`;
      expect(await success(request("GET", unchanged))).toMatchObject({ total: 1, items: [{ id: first!.price.id }] });
      expect(await success(request("GET", winning))).toMatchObject({ total: 2, items: [{ net: "13.000000" }, { id: second!.price.id }] });
      expect(await success(request("GET", supplier.list))).toMatchObject({ total: 1, items: [{ id: initial.id }] });
    });

    it("roundtrips exact supplier edition CSV with protected text and rejects stale or unscoped imports", async () => {
      const supplier = await vendor("CSV roundtrip");
      const { articleId: _articleId, ...entry } = await supplier.entry("=2+3");
      const native = await success<PriceListEdition>(request("POST", supplier.list, {
        ...publication([{ ...entry, conditions: {
          tiers: [{ minQuantity: "4", net: "8.123456" }],
          discountTiers: [{ minQuantity: "9", basisPoints: 250 }],
        } }]),
        name: "+Article, supplier",
      }));
      const ids = native.entries.map(({ price }) => price.id);
      const selection = { kind: "ids", asOf: "2026-06-01", ids };
      await failure(request("POST", changes + "/export", { selection }, "viewer"), 403);
      await failure(request("POST", changes + "/export", { selection }, "owner", siblingProject), 404);
      const exported = await success<{ csv: string; rows: number }>(request("POST", changes + "/export", { selection }));
      expect(exported).toMatchObject({ rows: 1 });
      expect(exported.csv).toContain('"text:=2+3"');
      expect(exported.csv).toContain('"text:+Article, supplier"');
      expect(exported.csv).not.toContain('"=2+3"');
      const preview = (csv: string, project = projectId) => success<PriceChangePreview>(request(
        "POST", changes + "/preview", { input: { kind: "csv", csv } }, "editor", project,
      ));
      const same = await preview(exported.csv);
      expect(same.rows).toMatchObject([{ status: "unchanged", lines: [{ before: "9.123456", after: "9.123456" }] }]);
      const invalid = await preview(exported.csv.replace('"9.123456"', '"=1+2"'));
      expect(invalid).toMatchObject({ errors: [{ row: 2, code: "PRICE_CSV_ROW_INVALID" }], stageable: false });
      const sibling = await preview(exported.csv, siblingProject);
      expect(sibling).toMatchObject({ rows: [{ status: "blocked", before: null, after: null }], stageable: false });
      expect(JSON.stringify(sibling.rows)).not.toContain("9.123456");

      const csv = exported.csv.replace('"9.123456"', '"11.111111"');
      const previewed = await preview(csv);
      const input = { kind: "csv", csv };
      const staged = await success<PriceChangeDetail>(request("POST", changes + "/stage", {
        input, fingerprint: previewed.fingerprint, requestId: randomUUID(), reason: "Adjusted base price from supplier file",
      }, "editor"));
      const target = `${changes}/${staged.id}`;
      const approved = await success<PriceChangeDetail>(request("POST", target + "/decision", {
        fingerprint: staged.fingerprint, decision: "approve", reason: "Checked file, tiers and dates",
      }));
      const applied = await success<PriceChangeSummary>(request("POST", target + "/run", {
        fingerprint: approved.fingerprint, expectedVersion: approved.version, requestId: randomUUID(),
      }));
      expect(applied.phase).toBe("completed");
      const editions = await success<PriceListEditionPage>(request("GET", supplier.list + "?code=CATALOG"));
      expect(editions.items.map(({ revision }) => revision)).toEqual([2, 1]);
      const current = await success<PriceListEdition>(request("GET", supplier.list + "/" + editions.items[0]!.id));
      expect(current.entries[0]!.price).toMatchObject({
        net: "11.111111", validFrom: native.validFrom, validUntil: native.validUntil,
        conditions: native.entries[0]!.price.conditions,
      });
      const stale = await preview(csv);
      expect(stale.rows).toMatchObject([{ status: "blocked", reason: "PRICE_LIST_REVISION_CONFLICT" }]);
    });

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
