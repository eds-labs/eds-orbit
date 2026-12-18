import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import type { BomView } from "../../../packages/schemas/src/inventory-bundles.ts";
import {
  salesArticleReferenceView,
  salesArticleSearchView,
  salesCustomerSearchView,
} from "../../../packages/schemas/src/sales-draft-search.ts";
import { salesLineCatalogView } from "../../../packages/schemas/src/sales-line.ts";
import {
  salesOrderDraftView,
  type SalesOrderDraftLine,
} from "../../../packages/schemas/src/sales-order-draft.ts";
import { salesOrderReleasePreviewView } from "../../../packages/schemas/src/sales-order-release.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

type Actor = "owner" | "editor" | "viewer";
type Article = {
  id: string;
  version: number;
  positions: Array<{ id: string }>;
};
type Offer = { id: string; snapshot: { lines: SalesOrderDraftLine[] } };
type Order = {
  id: string;
  lines: Array<{
    id: string;
    itemId: string | null;
    articleId: string | null;
    serviceEligible: boolean;
    setSnapshot: {
      versionId: string;
      components: Array<{ itemId: string }>;
    } | null;
  }>;
};

const soldOn = new Date().toISOString().slice(0, 10);
const warehouse = "Main warehouse";
const sales = "/finance/sales";
const drafts = sales + "/order-drafts";
const catalogPath = sales + "/line-catalog";
const inventory = "/inventory";
const articles = inventory + "/articles";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08-UX.10 article selection before stock allocation",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    let customerId: string;
    const cookies = new Map<Actor, string>();

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_CRM: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_SALES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      app = await buildServer();
      fixture = await shippingFixture();
      await fixture.run(async (tx, { workspaceId, projectId }) => {
        const { counterpartyId } = await tx.crmCompany.findUniqueOrThrow({
          where: { id: fixture.companies.customerA!.id },
        });
        customerId = (
          await tx.salesCustomerProfile.create({
            data: {
              workspaceId,
              projectId,
              id: randomUUID(),
              partnerId: counterpartyId!,
              number: 921,
              formattedNumber: "CUSTOMER-921",
            },
          })
        ).id;
      });
      const { workspaceId, projectId } = fixture;
      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId,
          projectId,
          userId: fixture.people.editor!.id,
          moduleId: "inventory",
          role: "none",
        },
      });
      for (const [index, actor] of (
        ["owner", "editor", "viewer"] as const
      ).entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${151 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode, response.body).toBe(200);
        const headers = response.headers["set-cookie"];
        cookies.set(
          actor,
          (Array.isArray(headers) ? headers : [headers])
            .map((entry) => entry!.split(";")[0])
            .join("; "),
        );
      }
    });

    afterAll(async () => {
      await app?.close();
      if (fixture) {
        await authDb.workspace.deleteMany({
          where: { id: fixture.workspaceId },
        });
        await authDb.user.deleteMany({
          where: {
            id: { in: Object.values(fixture.people).map(({ id }) => id) },
          },
        });
      }
      vi.unstubAllEnvs();
    });

    function call(
      method: "GET" | "POST" | "PUT",
      path: string,
      data?: object,
      actor: Actor = "owner",
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(actor)!,
        },
        payload: data,
      });
    }

    async function okay<T>(request: ReturnType<typeof call>): Promise<T> {
      const result = await request;
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }

    async function denied(
      request: ReturnType<typeof call>,
      status: number,
      code?: string,
    ) {
      const result = await request;
      expect(result.statusCode, result.body).toBe(status);
      if (code) expect(result.json()).toMatchObject({ error: { code } });
    }

    async function createArticle(sku: string, name: string, input = {}) {
      return okay<Article>(
        call("POST", articles, {
          sku,
          name,
          baseUnitCode: "piece",
          activate: true,
          ...input,
        }),
      );
    }

    function addPosition(articleId: string, location = warehouse) {
      return okay<Article>(
        call("POST", `${articles}/${articleId}/positions`, {
          location,
        }),
      );
    }

    async function receive(itemId: string, quantity: number) {
      await okay(
        call("POST", `${inventory}/items/${itemId}/movements`, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: quantity,
          reason: "Synthetic custody fixture",
        }),
      );
    }

    function line(description: string, source: Partial<SalesOrderDraftLine>) {
      return {
        id: randomUUID(),
        description,
        quantity: 1,
        unit: "piece",
        unitNet: "30.00",
        taxBasisPoints: 1900,
        ...source,
      };
    }

    function draftInput(lines: SalesOrderDraftLine[], direct = false) {
      return {
        id: randomUUID(),
        customerId,
        currency: "EUR",
        ...(direct && { immediateSale: true }),
        address: {
          street: "21 Sale Lane",
          postalCode: "10115",
          city: "Berlin",
          countryCode: "DE",
        },
        lines,
      };
    }

    async function createDraft(lines: SalesOrderDraftLine[], direct = false) {
      return salesOrderDraftView.parse(
        await okay(call("POST", drafts, draftInput(lines, direct))),
      );
    }

    function offerInput(lines: SalesOrderDraftLine[]) {
      return {
        ...fixture.offerInput,
        externalKey: randomUUID(),
        lifecycle: "draft",
        snapshot: { ...fixture.offerInput.snapshot, lines },
      };
    }

    async function acceptOffer(id: string) {
      await okay(
        call("POST", `${sales}/offers/${id}/release`, { confirmed: true }),
      );
      await okay(
        call("POST", `${sales}/offers/${id}/accept`, { confirmed: true }),
      );
    }

    const orderPath = (id: string) => `${sales}/orders/${id}`;
    const releasePreview = (id: string) =>
      call("GET", orderPath(id) + "/release-preview");

    async function release(id: string) {
      const { approvalHash, expectedVersion } =
        salesOrderReleasePreviewView.parse(await okay(releasePreview(id)));
      return okay<Order>(
        call("POST", orderPath(id) + "/release", {
          approvalHash,
          expectedVersion,
          confirmed: true,
        }),
      );
    }

    async function fanVariants() {
      const group = await okay<{ id: string }>(
        call("POST", inventory + "/attribute-groups", {
          code: "FAN_TECH",
          name: "Technical details",
        }),
      );
      const axis = await okay<{ id: string }>(
        call("POST", inventory + "/attributes", {
          groupId: group.id,
          code: "FAN_VOLTAGE",
          name: "Rated voltage",
          kind: "single",
          variantAxis: true,
        }),
      );
      const variants = [];
      for (const voltage of [24, 48]) {
        const sku = `FAN-${voltage}V`;
        const option = await okay<{ id: string }>(
          call("POST", `${inventory}/attributes/${axis.id}/options`, {
            code: sku,
            name: `${voltage} V`,
          }),
        );
        variants.push({
          sku,
          name: `Cooling fan, ${voltage} V`,
          optionIds: [option.id],
        });
      }
      const groups = inventory + "/variant-groups";
      const { group: parent } = await okay<{
        group: { id: string; version: number };
      }>(
        call("POST", groups, {
          code: "FAN",
          name: "Cooling fan",
          baseUnitCode: "piece",
          axisIds: [axis.id],
        }),
      );
      const applied = await okay<{ variants: Array<{ articleId: string }> }>(
        call("POST", `${groups}/${parent.id}/apply`, {
          version: parent.version,
          activate: true,
          variants,
        }),
      );
      return {
        parentId: parent.id,
        zero: await addPosition(applied.variants[0]!.articleId),
        available: await addPosition(applied.variants[1]!.articleId),
      };
    }

    async function kit(sku: string) {
      const taxClass = await okay<{ id: string }>(
        call("POST", `${inventory}/tax-classes`, {
          code: sku,
          name: "Synthetic standard set tax class",
        }),
      );
      const part = await createArticle(sku + "-PART", "Set component", {
        master: { salesEnabled: false, taxClassId: taxClass.id },
      });
      const set = await createArticle(sku, "Valve repair kit", {
        activate: false,
        master: { articleType: "bundle", taxClassId: taxClass.id },
      });
      const bom = `${articles}/${set.id}/bom`;
      const version = await okay<BomView>(
        call("PUT", bom, {
          description: null,
          validUntil: null,
          components: [
            {
              articleId: part.id,
              quantity: "2",
              unitCode: "piece",
              note: null,
            },
          ],
        }),
      );
      const active = await okay<BomView>(
        call("POST", bom + "/activate", {
          version: version.versions[0]!.revision,
        }),
      );
      await okay(
        call("POST", `${articles}/${set.id}/lifecycle`, {
          target: "active",
          version: set.version,
        }),
      );
      return { set, part, versionId: active.activeVersionId };
    }

    async function searchArticles(q: string, page = 1, pageSize = 20) {
      const params = new URLSearchParams({
        q,
        page: String(page),
        pageSize: String(pageSize),
      });
      return salesArticleSearchView.parse(
        await okay(call("GET", `${catalogPath}/search?${params}`)),
      );
    }

    async function searchCustomers(
      params: Record<string, string>,
      projectId = fixture.projectId,
    ) {
      return salesCustomerSearchView.parse(
        await okay(
          call(
            "GET",
            `${sales}/customer-search?${new URLSearchParams(params)}`,
            undefined,
            "owner",
            projectId,
          ),
        ),
      );
    }

    it("pages large project directories and finds exact or partial master identifiers", async () => {
      const target = await createArticle("AP08-SEARCH-VALVE", "Flanged valve", {
        ean: "4006381333931",
        manufacturerPartNumber: "HAN-FLANGE-38",
      });
      await fixture.run(async (tx, { workspaceId, projectId }) => {
        const scope = { workspaceId, projectId };
        await tx.inventoryArticleIdentifier.create({
          data: {
            ...scope,
            id: randomUUID(),
            articleId: target.id,
            kind: "alternate_sku",
            value: "ALT-RIG-38",
          },
        });
        const filler = Array.from({ length: 1_005 }, (_, i) => ({
          id: randomUUID(),
          number: 10_000 + i,
          suffix: String(i).padStart(4, "0"),
        }));
        await tx.inventoryArticle.createMany({
          data: filler.map(({ id, suffix }) => ({
            ...scope,
            id,
            sku: `AP08-SEARCH-FILLER-${suffix}`,
            name: `Filler ${suffix}`,
            unit: "piece",
            baseUnitCode: "piece",
          })),
        });
        await tx.financeCounterparty.createMany({
          data: filler.map(({ id, suffix }) => ({
            ...scope,
            id,
            name: `Customer filler ${suffix}`,
            normalizedName: `customer filler ${suffix}`,
          })),
        });
        await tx.salesCustomerProfile.createMany({
          data: filler.map(({ id, number }) => ({
            ...scope,
            id,
            partnerId: id,
            number,
          })),
        });
        const profile = await tx.salesCustomerProfile.findUniqueOrThrow({
          where: { id: customerId },
          select: { partnerId: true },
        });
        await tx.businessPartnerAddress.createMany({
          data: [
            {
              ...scope,
              id: randomUUID(),
              partnerId: profile.partnerId,
              kind: "billing",
              audience: "crm",
              street: "Fixture street",
              postalCode: "10000",
              city: "Fixtureville",
              countryCode: "DE",
            },
            {
              ...scope,
              id: randomUUID(),
              partnerId: profile.partnerId,
              kind: "business",
              audience: "inventory",
              street: "Fixture street",
              postalCode: "10000",
              city: "Privateville",
              countryCode: "DE",
            },
          ],
        });
      });
      for (const q of [
        "AP08-search-valve",
        "search-val",
        "flanged valve",
        "4006381333931",
        "133393",
        "flange-38",
        "alt-rig",
      ]) {
        expect((await searchArticles(q)).items[0]).toMatchObject({
          id: target.id,
          kind: "stock",
          available: null,
          baseUnitCode: "piece",
        });
      }
      const first = await searchArticles("ap08-search-filler", 1, 25);
      const last = await searchArticles("ap08-search-filler", 41, 25);
      expect(first).toMatchObject({
        page: 1,
        hasMore: true,
        items: { length: 25 },
      });
      expect(last).toMatchObject({
        page: 41,
        hasMore: false,
        items: { length: 5 },
      });
      expect(last.items.map(({ sku }) => sku)).not.toContain(
        first.items[0]!.sku,
      );
      await denied(call("GET", `${catalogPath}/search?pageSize=51`), 400);
      expect(
        await okay(
          call("GET", `${catalogPath}/search?q=flanged`, undefined, "editor"),
        ),
      ).toEqual({
        availability: "forbidden",
        items: [],
        page: 1,
        hasMore: false,
      });
      await denied(
        call("GET", `${catalogPath}/search`, undefined, "viewer"),
        403,
      );
      vi.stubEnv("ORBIT_INVENTORY", "false");
      try {
        expect(await searchArticles("flanged")).toEqual({
          availability: "unavailable",
          items: [],
          page: 1,
          hasMore: false,
        });
      } finally {
        vi.stubEnv("ORBIT_INVENTORY", "true");
      }
      const foreign = salesArticleReferenceView.parse(
        await okay(
          call(
            "GET",
            `${catalogPath}/references?articleId=${target.id}`,
            undefined,
            "owner",
            fixture.otherProjectId,
          ),
        ),
      );
      expect(foreign.stockArticles).toEqual([]);

      const customerPage = await searchCustomers({
        q: "customer filler",
        page: "41",
        pageSize: "25",
      });
      expect(customerPage).toMatchObject({
        page: 41,
        hasMore: false,
        items: { length: 5 },
      });
      for (const q of ["customer-921", "921", "customerA", "fixturev"]) {
        expect((await searchCustomers({ q })).items[0]).toMatchObject({
          customerId,
          city: "Fixtureville",
        });
      }
      expect((await searchCustomers({ q: "privateville" })).items).toEqual([]);
      expect((await searchCustomers({ customerId })).items[0]?.customerId).toBe(
        customerId,
      );
      expect(
        (await searchCustomers({ customerId }, fixture.otherProjectId)).items,
      ).toEqual([]);
      expect(
        (await searchCustomers({ companyId: fixture.companies.customerB!.id }))
          .items[0]?.customerId,
      ).toBeNull();
      expect(
        (await searchCustomers({ q: "customerB", includeCompanies: "true" }))
          .items[0]?.companyId,
      ).toBe(fixture.companies.customerB!.id);
      expect((await searchCustomers({ q: "customerB" })).items).toEqual([]);
      expect(
        await okay(call("GET", `${sales}/context?includeDirectory=false`)),
      ).toMatchObject({ customers: [], companies: [] });
      const overview = await okay(call("GET", `${sales}?includeCatalog=false`));
      expect(overview).toHaveProperty("contentLanguages");
      expect(overview).not.toHaveProperty("stockArticles");
      await denied(
        call("GET", `${sales}/customer-search`, undefined, "viewer"),
        403,
      );
    });

    it("lists sellable item masters by identity and reopens the same references in both editors", async () => {
      const missing = await createArticle("0001", "Test");
      const { parentId, zero, available } = await fanVariants();
      const otherLocation = await addPosition(
        available.id,
        "Service warehouse",
      );
      await receive(available.positions[0]!.id, 8);
      const service = await createArticle("LABOR", "Installation", {
        baseUnitCode: "h",
        master: { articleType: "service", stockMode: "none" },
      });
      const blocked = await createArticle("BLOCKED", "Blocked valve", {
        location: warehouse,
        master: { salesEnabled: false },
      });
      const { set } = await kit("REPAIR-SET");
      const response = await call("GET", catalogPath);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      const catalog = salesLineCatalogView.parse(response.json());
      expect(catalog.availability).toBe("ready");
      expect((await searchArticles("0001")).items[0]).toMatchObject({
        id: missing.id,
        available: null,
        kind: "stock",
      });
      expect((await searchArticles("LABOR")).items[0]).toMatchObject({
        id: service.id,
        kind: "service",
        available: null,
      });
      expect((await searchArticles("REPAIR-SET")).items[0]).toMatchObject({
        id: set.id,
        kind: "set",
      });
      expect((await searchArticles("BLOCKED")).items).toEqual([]);
      const zeroMatches = await searchArticles("fan");
      expect(zeroMatches.items).toContainEqual(
        expect.objectContaining({ id: zero.id, isVariant: true, available: 0 }),
      );
      const locations = salesArticleReferenceView.parse(
        await okay(
          call(
            "GET",
            `${catalogPath}/references?articleId=${available.id}&pageSize=1`,
          ),
        ),
      );
      expect(locations).toMatchObject({
        page: 1,
        hasMore: true,
        items: [{ id: available.positions[0]!.id, available: 8 }],
      });
      const secondLocation = salesArticleReferenceView.parse(
        await okay(
          call(
            "GET",
            `${catalogPath}/references?itemId=${otherLocation.positions.find(({ id }) => id !== available.positions[0]!.id)!.id}`,
          ),
        ),
      );
      expect(secondLocation).toMatchObject({
        hasMore: false,
        items: [{ articleId: available.id, available: 0 }],
      });

      expect(catalog.stockArticles).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: missing.id,
            sku: "0001",
            name: "Test",
          }),
          expect.objectContaining({ id: zero.id, sku: "FAN-24V" }),
          expect.objectContaining({ id: available.id, sku: "FAN-48V" }),
        ]),
      );
      expect(
        catalog.stockArticles.filter(({ id }) => id === available.id),
      ).toHaveLength(1);
      expect(catalog.stockArticles.map(({ id }) => id)).not.toContain(
        blocked.id,
      );
      expect(catalog.stockArticles.map(({ id }) => id)).not.toContain(parentId);
      expect(catalog.nonstockArticles.map(({ id }) => id)).toEqual([
        service.id,
      ]);
      expect(catalog.setArticles).toEqual([
        expect.objectContaining({ id: set.id, locations: [] }),
      ]);
      expect(
        catalog.items.filter(({ articleId }) => articleId === missing.id),
      ).toHaveLength(0);
      expect(
        catalog.items.filter(({ articleId }) => articleId === available.id),
      ).toEqual(
        expect.arrayContaining(
          otherLocation.positions.map(({ id }) =>
            expect.objectContaining({ id }),
          ),
        ),
      );
      expect(catalog.items.map(({ articleId }) => articleId)).not.toContain(
        blocked.id,
      );

      const lines = [
        line("Test", { articleId: missing.id }),
        line("Cooling fan, 24 V", { articleId: zero.id }),
        line("Cooling fan, 48 V", { articleId: available.id }),
        line("Installation", {
          articleId: service.id,
          unit: "h",
          quantity: "1.5",
        }),
        line("Valve repair kit", { articleId: set.id }),
        line("Cooling fan from Main warehouse", {
          itemId: available.positions[0]!.id,
        }),
      ];
      const saved = await createDraft(lines);
      const reopened = salesOrderDraftView.parse(
        await okay(call("GET", `${drafts}/${saved.id}`)),
      );
      expect(reopened).toEqual(saved);
      expect(reopened.lines).toMatchObject(lines);
      expect(
        reopened.lines.map(({ unitSnapshot }) => unitSnapshot?.baseQuantity),
      ).toEqual([1, 1, 1, null, 1, 1]);

      const offer = await okay<Offer>(
        call("POST", sales + "/offers", offerInput(lines)),
      );
      const reopenedOffer = await okay<Offer>(
        call("GET", `${sales}/offers/${offer.id}`),
      );
      expect(reopenedOffer.snapshot.lines).toMatchObject(lines);
      expect(await okay(call("GET", catalogPath, undefined, "editor"))).toEqual(
        {
          availability: "forbidden",
          items: [],
          stockArticles: [],
          setArticles: [],
          nonstockArticles: [],
        },
      );
      await denied(
        call("POST", drafts, draftInput([lines[0]!]), "editor"),
        404,
        "MODULE_NOT_AVAILABLE",
      );
      await denied(
        call("POST", sales + "/offers", offerInput([lines[0]!]), "editor"),
        404,
        "MODULE_NOT_AVAILABLE",
      );
      await denied(call("GET", catalogPath, undefined, "viewer"), 403);
      await denied(
        call(
          "GET",
          `${drafts}/${saved.id}`,
          undefined,
          "owner",
          fixture.otherProjectId,
        ),
        404,
      );
      const foreign = salesLineCatalogView.parse(
        await okay(
          call("GET", catalogPath, undefined, "owner", fixture.otherProjectId),
        ),
      );
      expect(foreign.availability).toBe("ready");
      expect(foreign.stockArticles).toEqual([]);
      const foreignReference = await okay<Article>(
        call(
          "POST",
          articles,
          {
            sku: "OTHER-0001",
            name: "Other project valve",
            baseUnitCode: "piece",
            activate: true,
          },
          "owner",
          fixture.otherProjectId,
        ),
      );
      const foreignLines = [
        line("Other project valve", { articleId: foreignReference.id }),
      ];
      await denied(
        call("POST", drafts, draftInput(foreignLines)),
        404,
        "NOT_FOUND",
      );
      await denied(
        call("POST", sales + "/offers", offerInput(foreignLines)),
        404,
        "NOT_FOUND",
      );
      const blockedLines = [line("Blocked valve", { articleId: blocked.id })];
      await denied(
        call("POST", drafts, draftInput(blockedLines)),
        409,
        "ARTICLE_SALE_DISABLED",
      );
      await denied(
        call("POST", sales + "/offers", offerInput(blockedLines)),
        409,
        "ARTICLE_SALE_DISABLED",
      );
      expect(
        (await okay<Article>(call("GET", `${articles}/${missing.id}`)))
          .positions,
      ).toEqual([]);
    });

    it("binds the master to a real stock position and still enforces reservation, delivery and pickup", async () => {
      const physical = await createArticle("DELAYED-STOCK", "Replacement pump");
      const lines = [line("Replacement pump", { articleId: physical.id })];
      const saved = await createDraft(lines);
      await denied(
        releasePreview(saved.id),
        409,
        "SALE_STOCK_POSITION_REQUIRED",
      );

      const offer = await okay<Offer>(
        call("POST", sales + "/offers", offerInput(lines)),
      );
      await acceptOffer(offer.id);
      const convert = () => call("POST", `${sales}/offers/${offer.id}/order`);
      await denied(convert(), 409, "SALE_STOCK_POSITION_REQUIRED");

      const position = (await addPosition(physical.id)).positions[0]!.id;
      const order = await release(saved.id);
      const converted = await okay<Order>(convert());
      for (const released of [order, converted]) {
        expect(released.lines[0]).toMatchObject({
          itemId: position,
          serviceEligible: false,
        });
      }
      expect(
        (await okay<Offer>(call("GET", `${sales}/offers/${offer.id}`))).snapshot
          .lines,
      ).toMatchObject(lines);

      const operation = {
        externalKey: randomUUID(),
        lines: [{ lineId: order.lines[0]!.id, quantity: 1 }],
      };
      await denied(
        call("POST", orderPath(order.id) + "/reserve", operation),
        409,
        "STOCK_UNAVAILABLE",
      );
      await denied(
        call("POST", orderPath(order.id) + "/deliver", {
          ...operation,
          deliveredOn: soldOn,
        }),
        409,
        "QUANTITY_NOT_RESERVED",
      );
      const pickup = await createDraft(lines, true);
      const requestId = randomUUID();
      const book = () =>
        call("POST", orderPath(pickup.id) + "/immediate-sale", {
          expectedVersion: pickup.version,
          soldOn,
          confirmed: true,
          requestId,
        });
      await denied(book(), 409, "DELIVERY_STOCK_UNAVAILABLE");
      expect(
        salesOrderDraftView.parse(
          await okay(call("GET", `${drafts}/${pickup.id}`)),
        ),
      ).toEqual(pickup);

      await receive(position, 2);
      await okay(call("POST", orderPath(order.id) + "/reserve", operation));
      await okay(
        call("POST", orderPath(order.id) + "/deliver", {
          ...operation,
          deliveredOn: soldOn,
        }),
      );
      await okay(book());
      const stock = await fixture.run((tx) =>
        tx.financeStockItem.findUniqueOrThrow({ where: { id: position } }),
      );
      expect(stock).toMatchObject({
        articleId: physical.id,
        onHand: 0,
        reserved: 0,
      });
    });

    it("pins a set recipe in both documents and allocates its components only at release", async () => {
      const { set, part, versionId } = await kit("KIT-DELAYED");
      const lines = [line("Valve repair kit", { articleId: set.id })];
      const draft = await createDraft(lines);
      const offer = await okay<Offer>(
        call("POST", sales + "/offers", offerInput(lines)),
      );
      await acceptOffer(offer.id);
      const convert = () => call("POST", `${sales}/offers/${offer.id}/order`);
      await denied(releasePreview(draft.id), 409, "SET_LOCATION_REQUIRED");
      await denied(convert(), 409, "SET_LOCATION_REQUIRED");
      const position = (await addPosition(part.id)).positions[0]!.id;
      const order = await release(draft.id);
      const converted = await okay<Order>(convert());
      for (const materialized of [order, converted]) {
        const released = materialized.lines[0]!;
        expect(released).toMatchObject({
          articleId: set.id,
          itemId: null,
          serviceEligible: false,
          setSnapshot: {
            versionId,
            components: [{ itemId: position, quantityPerSet: 2 }],
          },
        });
      }
    });

    it("requires explicit allocation when a master has several positions", async () => {
      const article = await createArticle(
        "MULTI-WAREHOUSE",
        "Available at several warehouses",
        {
          location: warehouse,
        },
      );
      await addPosition(article.id, "Service warehouse");
      const draft = await createDraft([
        line("Ambiguous stock article", { articleId: article.id }),
      ]);
      await denied(
        releasePreview(draft.id),
        409,
        "SALE_STOCK_POSITION_AMBIGUOUS",
      );
      const bound = await createDraft([
        line("Explicit warehouse", { itemId: article.positions[0]!.id }),
      ]);
      expect((await release(bound.id)).lines[0]!.itemId).toBe(
        article.positions[0]!.id,
      );
    });
  },
);
