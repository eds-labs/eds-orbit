import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import type { BomView } from "../../../packages/schemas/src/inventory-bundles.ts";
import type {
  OfferRelationSuggestions,
  RelationView,
} from "../../../packages/schemas/src/inventory-relations.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import * as sales from "../src/modules/sales/contract.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

type Article = {
  id: string;
  version: number;
  positions: Array<{ id: string }>;
};
const warehouse = "Relation test warehouse";
const date = "2026-12-03";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP01.6b Sales relationships in PostgreSQL",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    const cookies: Record<string, string> = {};
    let issuerReleaseId: string;
    const call = (
      who: string,
      method: "GET" | "POST" | "PATCH" | "PUT",
      url: string,
      payload?: object,
    ) =>
      app.inject({
        method,
        url,
        ...(payload ? { payload } : {}),
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies[who] ?? "",
          [CLIENT_IP_HEADER]: `198.18.${randomBytes(1)[0]}.${(randomBytes(1)[0]! % 254) + 1}`,
        },
      });
    const base = () => `/api/projects/${fixture.projectId}`;
    const inventory = () => `${base()}/inventory`;
    const salesPath = () => `${base()}/finance/sales`;
    const ok = async <T>(request: ReturnType<typeof call>): Promise<T> => {
      const response = await request;
      expect(response.statusCode, response.body).toBe(200);
      return response.json();
    };
    async function article(name: string, extra: object = {}) {
      return ok<Article>(
        call("owner", "POST", `${inventory()}/articles`, {
          name,
          sku: randomUUID(),
          baseUnitCode: "piece",
          location: warehouse,
          activate: true,
          ...extra,
        }),
      );
    }
    const relationPath = (articleId: string) =>
      `${inventory()}/articles/${articleId}/relations`;
    async function writeRelations(
      articleId: string,
      entries: Array<{
        targetId: string;
        kind: string;
        active: boolean;
        note: string | null;
      }>,
    ) {
      const path = relationPath(articleId);
      const view = await ok<RelationView>(call("owner", "GET", path));
      return ok<RelationView>(
        call("owner", "PUT", path, {
          version: view.version,
          groupVersion: view.groupVersion,
          entries,
          exclusions: [],
          replaceKinds: [],
        }),
      );
    }
    const link = (
      kind: string,
      { id }: Article,
      note: string | null = null,
    ) => ({ kind, targetId: id, active: true, note });
    function offerFor(lines: object[]) {
      return {
        ...fixture.offerInput,
        externalKey: randomUUID(),
        snapshot: { ...fixture.offerInput.snapshot, lines },
      };
    }
    const itemQuote = (
      itemId: string,
      quantity = 1,
      unitNet = "10.00",
      taxBasisPoints = 1900,
    ) => ({ itemId, quantity, unitNet, taxBasisPoints });

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_SALES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_FINANCE: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      fixture = await shippingFixture();
      for (const who of ["owner", "editor", "viewer"]) {
        const { email, password } = fixture.people[who]!;
        const auth = await call(
          "anonymous",
          "POST",
          "/api/auth/sign-in/email",
          { email, password },
        );
        expect(auth.statusCode, auth.body).toBe(200);
        const rawCookie = auth.headers["set-cookie"];
        cookies[who] = (Array.isArray(rawCookie) ? rawCookie : [rawCookie])
          .map((value) => value!.split(";")[0])
          .join("; ");
      }
      await fixture.run(async (tx, scope) => {
        await saveCompanyData(tx, scope, {
          version: 0,
          profile: {
            ...emptyCompanyProfile,
            legalName: "Synthetic Seller",
            address: {
              ...emptyCompanyProfile.address,
              street: "1 Test Lane",
              city: "Test",
              country: "DE",
            },
          },
        });
        issuerReleaseId = (
          await sales.releaseIssuer(tx, scope, {
            profileVersion: 1,
            confirmed: true,
            fields: ["legalName", "address"],
          })
        ).id;
      });
    }, 60_000);

    afterAll(async () => {
      await app?.close();
      if (fixture)
        await authDb.workspace.delete({ where: { id: fixture.workspaceId } });
      await closeDatabase();
    });

    it("scopes and paginates selectable targets after deduplication and exposes only the reasons", async () => {
      const source = await article("Source for scoped suggestions");
      const tool = await article("A accessory");
      const spare = await article("B spare");
      const blocked = await article("C disabled", {
        master: { salesEnabled: false },
      });
      const archived = await article("D archived");
      await ok(
        call(
          "owner",
          "POST",
          `${inventory()}/articles/${archived.id}/lifecycle`,
          { target: "archived", version: archived.version },
        ),
      );
      const before = await fixture.run((tx) => tx.financeStockMovement.count());
      await writeRelations(source.id, [
        link("accessory", tool, "Private service procedure"),
        link("cross_sell", tool),
        link("spare_part", spare),
        link("up_sell", blocked),
        link("spare_part", archived),
      ]);
      const path = `${salesPath()}/offer-relations?itemId=${source.positions[0]!.id}&pageSize=1`;
      const first = await ok<OfferRelationSuggestions>(
        call("owner", "GET", path),
      );
      expect(first).toMatchObject({
        total: 2,
        page: 1,
        pageSize: 1,
        items: [
          {
            articleId: tool.id,
            reasons: [
              { kind: "accessory", origin: "own" },
              { kind: "cross_sell", origin: "own" },
            ],
            options: [
              {
                articleId: tool.id,
                itemId: tool.positions[0]!.id,
                location: warehouse,
              },
            ],
          },
        ],
      });
      expect(JSON.stringify(first)).not.toContain("Private service procedure");
      await expect(
        ok<OfferRelationSuggestions>(call("owner", "GET", `${path}&page=2`)),
      ).resolves.toMatchObject({ total: 2, items: [{ articleId: spare.id }] });
      expect((await call("owner", "GET", `${path}&page=0`)).statusCode).toBe(
        400,
      );
      expect(
        (
          await call(
            "owner",
            "GET",
            `${salesPath()}/offer-relations?articleId=${randomUUID()}`,
          )
        ).statusCode,
      ).toBe(404);
      expect((await call("anonymous", "GET", path)).statusCode).toBe(401);
      expect((await call("viewer", "GET", path)).statusCode).toBe(403);
      expect((await call("editor", "GET", path)).statusCode).toBe(200);
      const key = {
        projectId: fixture.projectId,
        userId: fixture.people.editor!.id,
        moduleId: "inventory",
      };
      await authDb.projectMemberModuleRole.create({
        data: { workspaceId: fixture.workspaceId, ...key, role: "none" },
      });
      try {
        expect((await call("editor", "GET", path)).statusCode).toBe(404);
      } finally {
        await authDb.projectMemberModuleRole.delete({
          where: { projectId_userId_moduleId: key },
        });
      }
      expect(await fixture.run((tx) => tx.financeStockMovement.count())).toBe(
        before,
      );
      const denied = await call(
        "owner",
        "POST",
        `${salesPath()}/offers`,
        offerFor([itemQuote(blocked.positions[0]!.id)]),
      );
      expect(denied.statusCode).toBe(409);
      expect(denied.body).toContain("ARTICLE_SALE_DISABLED");
    });

    it("uses normal offer revisions, set fulfilment and immutable sale and PDF data after relationship edits", async () => {
      const taxClass = await ok<{ id: string }>(
        call("owner", "POST", `${inventory()}/tax-classes`, {
          code: "REL-SET",
          name: "Set tax class",
        }),
      );
      const source = await article("Original article");
      const replacement = await article("New weight article", {
        baseUnitCode: "kg",
      });
      const component = await article("Only set component", {
        master: { salesEnabled: false, taxClassId: taxClass.id },
      });
      const set = await article("Related trade set", {
        location: undefined,
        activate: false,
        master: { articleType: "bundle", taxClassId: taxClass.id },
      });
      const bomPath = `${inventory()}/articles/${set.id}/bom`;
      const bom = await ok<BomView>(
        call("owner", "PUT", bomPath, {
          description: null,
          validUntil: null,
          components: [
            {
              articleId: component.id,
              quantity: "2",
              unitCode: "piece",
              note: null,
            },
          ],
        }),
      );
      await ok(
        call("owner", "POST", `${bomPath}/activate`, {
          version: bom.versions[0]!.revision,
        }),
      );
      await ok(
        call("owner", "POST", `${inventory()}/articles/${set.id}/lifecycle`, {
          target: "active",
          version: set.version,
        }),
      );
      await ok(
        call(
          "owner",
          "POST",
          `${inventory()}/items/${component.positions[0]!.id}/movements`,
          {
            externalKey: randomUUID(),
            kind: "receipt",
            delta: 20,
            reason: "Synthetic relationship acceptance",
          },
        ),
      );
      const linked = [
        link("accessory", set),
        link("alternative", replacement, "Private replacement note"),
      ];
      await writeRelations(source.id, linked);
      const suggested = await ok<OfferRelationSuggestions>(
        call(
          "owner",
          "GET",
          `${salesPath()}/offer-relations?itemId=${source.positions[0]!.id}`,
        ),
      );
      const setChoice = suggested.items.find(
        ({ articleId }) => articleId === set.id,
      )!.options[0]!;
      expect(setChoice).toEqual({
        itemId: null,
        articleId: set.id,
        location: warehouse,
      });
      const alternative = suggested.items.find(
        ({ articleId }) => articleId === replacement.id,
      )!;
      expect(alternative.unit).toBe("kg");
      const initialRequest = offerFor([
        itemQuote(source.positions[0]!.id),
        {
          articleId: setChoice.articleId,
          setLocation: setChoice.location,
          quantity: 2,
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ]);
      const offerPath = `${salesPath()}/offers`;
      const first = await ok<{ id: string; snapshot: object }>(
        call("owner", "POST", offerPath, initialRequest),
      );
      expect(
        await ok(call("owner", "POST", offerPath, initialRequest)),
      ).toEqual(first);
      expect(
        await fixture.run((tx) =>
          tx.financeSaleOffer.count({
            where: { externalKey: initialRequest.externalKey },
          }),
        ),
      ).toBe(1);
      expect(
        await fixture.run((tx) =>
          tx.financeStockMovement.count({ where: { kind: "reservation" } }),
        ),
      ).toBe(0);
      expect(first).not.toHaveProperty("setSnapshots");

      const useAlternative = itemQuote(
        alternative.options[0]!.itemId!,
        3,
        "12.50",
        700,
      );
      const revised = {
        ...initialRequest,
        revision: 2,
        snapshot: {
          ...initialRequest.snapshot,
          lines: [useAlternative, initialRequest.snapshot.lines[1]!],
        },
      };
      const invalid = await call("owner", "POST", offerPath, {
        ...revised,
        snapshot: {
          ...revised.snapshot,
          lines: [{ ...useAlternative, unitNet: "0" }],
        },
      });
      expect(invalid.statusCode).toBe(409);
      expect(invalid.body).toContain("PRICE_INVALID");
      const acceptedRevision = await ok<{
        id: string;
        snapshot: { lines: unknown[] };
      }>(call("owner", "POST", offerPath, revised));
      expect(acceptedRevision.snapshot.lines[0]).toMatchObject({
        itemId: useAlternative.itemId,
        articleName: "New weight article",
        quantity: 3,
        unitNet: "12.50",
        taxBasisPoints: 700,
      });
      expect(
        (await call("owner", "POST", `${offerPath}/${first.id}/accept`, {}))
          .statusCode,
      ).toBe(409);
      await ok(
        call("owner", "POST", `${offerPath}/${acceptedRevision.id}/accept`, {}),
      );
      const order = await ok<Awaited<ReturnType<typeof sales.createOrder>>>(
        call("owner", "POST", `${offerPath}/${acceptedRevision.id}/order`, {}),
      );
      const setLine = order.lines.find(
        ({ articleId }) => articleId === set.id,
      )!;
      expect(setLine.setSnapshot).toMatchObject({
        articleId: set.id,
        version: 1,
        location: warehouse,
        components: [{ articleId: component.id, quantityPerSet: 2 }],
      });
      const orderPath = `${salesPath()}/orders/${order.id}`;
      await ok(
        call("owner", "POST", `${orderPath}/reserve`, {
          externalKey: randomUUID(),
          lines: [{ lineId: setLine.id, quantity: 2 }],
        }),
      );
      expect(
        await fixture.run((tx) =>
          tx.financeStockMovement.findMany({
            where: { kind: "reservation" },
            select: { itemId: true, reservedDelta: true },
          }),
        ),
      ).toEqual([{ itemId: component.positions[0]!.id, reservedDelta: 4 }]);
      const delivery = await ok<{ id: string }>(
        call("owner", "POST", `${orderPath}/deliver`, {
          externalKey: randomUUID(),
          deliveredOn: date,
          lines: [{ lineId: setLine.id, quantity: 1 }],
        }),
      );
      const issued = await ok<{ id: string; snapshot: unknown }>(
        call(
          "owner",
          "POST",
          `${salesPath()}/deliveries/${delivery.id}/issue`,
          { issuerReleaseId, issueDate: date, dueDate: date, confirmed: true },
        ),
      );
      expect(issued.snapshot).toMatchObject({
        lines: [
          { articleName: "Related trade set", quantity: 1, unitNet: "30.00" },
        ],
      });
      const historical = () =>
        fixture.run(async (tx) => {
          const offers = await tx.financeSaleOffer.findMany({
            where: { externalKey: initialRequest.externalKey },
            orderBy: { revision: "asc" },
          });
          const lines = await tx.financeSaleLine.findMany({
            where: { orderId: order.id },
            orderBy: { position: "asc" },
          });
          const invoice = await tx.financeIssuedInvoice.findUniqueOrThrow({
            where: { id: issued.id },
          });
          return {
            offers,
            lines,
            invoice: {
              snapshot: invoice.snapshot,
              pdf: createHash("sha256").update(invoice.pdf).digest("hex"),
            },
          };
        });
      const before = await historical();
      await writeRelations(
        source.id,
        linked.map((entry) => ({
          ...entry,
          active: false,
          note: "Updated private note",
        })),
      );
      expect(await historical()).toEqual(before);
      expect(
        (await call("owner", "POST", offerPath, { ...revised, revision: 3 }))
          .body,
      ).toContain("OFFER_ALREADY_ACCEPTED");
      expect(JSON.stringify(issued.snapshot)).not.toContain(
        "Private replacement note",
      );
    });
  },
);
