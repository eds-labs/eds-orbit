import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { salesDeliveryListView } from "../../../packages/schemas/src/sales-delivery-list.ts";
import { salesRecordView } from "../../../packages/schemas/src/sales-record.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const privateValue = "Internal delivery request hash and billing notes";
const actorNames = ["owner", "editor", "viewer", "outsider"] as const;
type Actor = (typeof actorNames)[number];

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.12 scoped Sales delivery workspace",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let foreignWorkspaceId: string;
    let foreignProjectId: string;
    let main: Awaited<ReturnType<typeof seedMain>>;
    let sibling: Awaited<ReturnType<typeof seedSibling>>;
    const cookies = new Map<Actor, string>();

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      })) {
        vi.stubEnv(key, value);
      }
      app = await buildServer();
      fixture = await shippingFixture();
      for (const [index, actor] of actorNames.entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${149 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const headers = response.headers["set-cookie"];
        cookies.set(
          actor,
          (Array.isArray(headers) ? headers : [headers])
            .map((value) => value!.split(";")[0])
            .join("; "),
        );
      }
      foreignWorkspaceId = (
        await authDb.workspace.create({
          data: { name: "Synthetic unrelated delivery workspace" },
        })
      ).id;
      foreignProjectId = (
        await authDb.project.create({
          data: { workspaceId: foreignWorkspaceId, name: "Unrelated project" },
        })
      ).id;
      main = await seedMain();
      sibling = await seedSibling();
    });

    afterAll(async () => {
      await app?.close();
      if (foreignWorkspaceId)
        await authDb.workspace.deleteMany({
          where: { id: foreignWorkspaceId },
        });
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

    async function seedMain() {
      return fixture.run(async (tx, { workspaceId, projectId }) => {
        const tenant = { workspaceId, projectId };
        const releaseAt = new Date("2026-12-05T12:00:00Z");
        const offer = await tx.financeSaleOffer.create({
          data: {
            ...tenant,
            id: randomUUID(),
            companyId: fixture.companies.customerA!.id,
            externalKey: "Reference offer",
            revision: 1,
            createdAt: releaseAt,
            acceptedAt: releaseAt,
            snapshot: {
              businessType: "B2B",
              currency: "EUR",
              recipient: { name: "Pinned consignee", country: "DE" },
              destination: { kind: "pickup", country: "DE" },
              lines: [
                { description: "Carton", quantity: 3, unit: "box" },
                { description: "Review", quantity: 2, unit: "hour" },
              ],
              internalNote: privateValue,
            },
          },
        });
        const order = await tx.financeSaleOrder.create({
          data: {
            ...tenant,
            id: randomUUID(),
            offerId: offer.id,
            externalKey: "SO-read-12-100",
            destination: { kind: "delivery", country: "AT" },
          },
        });
        const warehouseId = randomUUID();
        const serviceId = randomUUID();
        await tx.financeSaleLine.createMany({
          data: [
            {
              ...tenant,
              id: warehouseId,
              orderId: order.id,
              position: 0,
              itemId: fixture.itemId,
              quantity: 3,
              delivered: 3,
              unitNet: "1.25",
              taxBasisPoints: 0,
              description: "Carton",
              articleName: "Packed item",
              unitSnapshot: {
                unitCode: "box",
                baseUnitCode: "piece",
                numerator: "2",
                denominator: "1",
                baseQuantity: 6,
              },
            },
            {
              ...tenant,
              id: serviceId,
              orderId: order.id,
              position: 1,
              quantity: 2,
              delivered: 2,
              unitNet: "2.50",
              taxBasisPoints: 0,
              description: "Review",
            },
          ],
        });

        const warehouse = await tx.financeDelivery.create({
          data: {
            ...tenant,
            id: randomUUID(),
            orderId: order.id,
            externalKey: "PACK_20%",
            requestHash: privateValue,
            deliveredOn: new Date("2026-12-06T00:00:00Z"),
            orderRevision: 1,
            destination: { kind: "delivery", country: "DE" },
            lines: [{ lineId: warehouseId, quantity: 1 }],
          },
        });
        const service = await tx.financeDelivery.create({
          data: {
            ...tenant,
            id: randomUUID(),
            orderId: order.id,
            externalKey: "PACKA20X",
            requestHash: privateValue,
            deliveredOn: new Date("2026-12-08T00:00:00Z"),
            lines: [{ lineId: serviceId, quantity: 2 }],
          },
        });
        const direct = await tx.financeDelivery.create({
          data: {
            ...tenant,
            id: randomUUID(),
            orderId: order.id,
            externalKey: "DIRECT-07",
            requestHash: privateValue,
            deliveredOn: new Date("2026-12-07T00:00:00Z"),
            directFulfillment: true,
            // An explicit revision conflicts with this unversioned legacy header.
            lines: [{ lineId: warehouseId, quantity: 2, orderRevision: 3 }],
          },
        });
        return { order, warehouse, service, direct, warehouseId, serviceId };
      });
    }

    async function seedSibling() {
      return fixture.run(
        async (tx, { workspaceId, projectId }) => {
          const tenant = { workspaceId, projectId };
          const partner = await tx.financeCounterparty.create({
            data: {
              ...tenant,
              id: randomUUID(),
              name: "Sibling synthetic",
              normalizedName: "sibling synthetic",
            },
          });
          const company = await tx.crmCompany.create({
            data: {
              ...tenant,
              id: randomUUID(),
              name: partner.name,
              externalKey: "sibling-synthetic",
              counterpartyId: partner.id,
            },
          });
          const offer = await tx.financeSaleOffer.create({
            data: {
              ...tenant,
              id: randomUUID(),
              companyId: company.id,
              externalKey: "Sibling only",
              revision: 1,
              snapshot: {},
            },
          });
          const order = await tx.financeSaleOrder.create({
            data: {
              ...tenant,
              id: randomUUID(),
              offerId: offer.id,
              externalKey: "SO-read-12-sibling",
            },
          });
          const delivery = await tx.financeDelivery.create({
            data: {
              ...tenant,
              id: randomUUID(),
              orderId: order.id,
              externalKey: "SIBLING-ONLY",
              requestHash: privateValue,
              deliveredOn: new Date("2026-12-09T00:00:00Z"),
              lines: [],
            },
          });
          return { delivery };
        },
        "owner",
        fixture.otherProjectId,
      );
    }

    function request(
      path: string,
      actor?: Actor,
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/finance/sales${path}`,
        headers: actor ? { cookie: cookies.get(actor)! } : {},
      });
    }

    async function read(path = "", actor: Actor = "owner") {
      const result = await request("/deliveries" + path, actor);
      expect(result.statusCode, result.body).toBe(200);
      expect(result.headers["cache-control"]).toBe("private, no-store");
      expect(result.body).not.toContain(privateValue);
      return salesDeliveryListView.parse(result.json());
    }

    it("classifies the document lines, pages before rendering and scopes search, sort and counts", async () => {
      const first = await read("?pageSize=1");
      expect(first).toMatchObject({
        total: 3,
        page: 1,
        pageSize: 1,
        items: [
          { id: main.service.id, kind: "service", deliveredOn: "2026-12-08" },
        ],
      });
      const second = await read("?pageSize=1&page=2");
      expect(second.items).toMatchObject([
        { id: main.direct.id, kind: "direct" },
      ]);
      const warehouse = await read(
        "?kind=delivery&sort=reference&direction=asc",
      );
      expect(warehouse.total).toBe(1);
      expect(warehouse.items).toEqual([
        {
          id: main.warehouse.id,
          kind: "delivery",
          reference: "PACK_20%",
          orderId: main.order.id,
          orderReference: main.order.externalKey,
          customerName: "Pinned consignee",
          orderRevision: 1,
          deliveredOn: "2026-12-06",
        },
      ]);
      expect(
        (await read(`?q=${encodeURIComponent("_20%")}`)).items,
      ).toMatchObject([{ id: main.warehouse.id }]);
      expect(
        (
          await read("?q=SO-read-12-100&sort=reference&direction=asc")
        ).items.map(({ reference }) => reference),
      ).toEqual(["DIRECT-07", "PACK_20%", "PACKA20X"]);
      expect(await read("?q=pinned%20consignee&kind=service&pageSize=1")).toMatchObject({
        total: 1,
        items: [{ id: main.service.id, customerName: "Pinned consignee" }],
      });
      expect(await read("?pageSize=1&page=11")).toMatchObject({
        items: [],
        total: 3,
      });
      expect(await read("?q=sibling")).toMatchObject({ items: [], total: 0 });
      expect(
        (await request("/deliveries?sort=orderRevision", "owner")).statusCode,
      ).toBe(400);
      expect(
        (await request("/deliveries?kind=invalid", "owner")).statusCode,
      ).toBe(400);
    });

    it("keeps the booked destination, scoped line IDs and exact quantities in the delivery record", async () => {
      const result = await request(
        `/records/delivery/${main.warehouse.id}`,
        "editor",
      );
      expect(result.statusCode, result.body).toBe(200);
      expect(result.body).not.toContain(privateValue);
      expect(salesRecordView.parse(result.json())).toMatchObject({
        kind: "delivery",
        deliveryKind: "delivery",
        netValue: { amount: "1.25", currency: "EUR", basis: "net" },
        documentDate: "2026-12-06",
        deliveryDestination: { kind: "delivery", country: "DE" },
        customerName: "Pinned consignee",
        source: {
          id: main.order.id,
          reference: main.order.externalKey,
          revision: 1,
        },
        lines: [
          {
            id: main.warehouseId,
            position: 1,
            description: "Carton",
            articleName: "Packed item",
            quantity: 1,
            unit: "box",
            unitSnapshot: {
              unitCode: "box",
              baseUnitCode: "piece",
              baseQuantity: 2,
            },
          },
        ],
      });
      const service = await request(
        `/records/delivery/${main.service.id}`,
        "editor",
      );
      expect(service.statusCode, service.body).toBe(200);
      expect(salesRecordView.parse(service.json())).toMatchObject({
        deliveryKind: "service",
        netValue: { amount: "5.00", currency: "EUR", basis: "net" },
        deliveryDestination: { kind: "pickup", country: "DE" },
        lines: [{ id: main.serviceId, position: 2, quantity: 2, unit: "hour" }],
      });
    });

    it("omits a misleading value when legacy quantity and header revisions disagree", async () => {
      const result = await request(`/records/delivery/${main.direct.id}`, "editor");
      expect(result.statusCode, result.body).toBe(200);
      const record = salesRecordView.parse(result.json());
      expect(record.lines).toMatchObject([{ id: main.warehouseId, quantity: 2 }]);
      expect(record.netValue).toBeUndefined();
      expect(record.lines[0]).not.toHaveProperty("unitNet");
    });

    it("enforces project, module and Sales read boundaries independent of Inventory", async () => {
      expect((await request("/deliveries")).statusCode).toBe(401);
      expect((await request("/deliveries", "viewer")).statusCode).toBe(403);
      expect((await request("/deliveries", "outsider")).statusCode).toBe(404);
      expect(
        (await request("/deliveries", "owner", foreignProjectId)).statusCode,
      ).toBe(404);
      expect(
        (await request(`/records/delivery/${sibling.delivery.id}`, "owner"))
          .statusCode,
      ).toBe(404);
      const isolate = await request(
        "/deliveries",
        "owner",
        fixture.otherProjectId,
      );
      expect(isolate.statusCode, isolate.body).toBe(200);
      expect(salesDeliveryListView.parse(isolate.json()).items).toMatchObject([
        { reference: "SIBLING-ONLY" },
      ]);

      const setEnabled = (moduleId: "inventory" | "sales", enabled: boolean) =>
        fixture.run(async (tx, { workspaceId, projectId }) => {
          await tx.projectModule.upsert({
            where: {
              workspaceId_projectId_moduleId: {
                workspaceId,
                projectId,
                moduleId,
              },
            },
            create: {
              workspaceId,
              projectId,
              moduleId,
              enabled,
              moduleVersion: "1.0.0",
            },
            update: { enabled },
          });
        });
      try {
        await setEnabled("inventory", false);
        expect((await read("", "editor")).total).toBe(3);
        await setEnabled("sales", false);
        expect((await request("/deliveries", "owner")).statusCode).toBe(404);
      } finally {
        await setEnabled("sales", true);
        await setEnabled("inventory", true);
      }
    });
  },
);
