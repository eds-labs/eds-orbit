import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  salesDispatchDetail,
  salesDispatchEligibility,
  salesDispatchPage,
} from "../../../packages/schemas/src/sales-dispatch-workspace.ts";
import * as sales from "../src/modules/sales/service.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08-WF.03 dispatch workspace",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let earlier: Awaited<ReturnType<typeof order>>;
    let later: Awaited<ReturnType<typeof order>>;
    let undated: Awaited<ReturnType<typeof order>>;
    const sessions = new Map<string, string>();

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_LOGISTICS: "true",
        ORBIT_SALES_DISPATCH_WORKSPACE: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      fixture = await shippingFixture();
      app = await buildServer();
      earlier = await order("Earlier", "2026-10-19");
      later = await order("Later", "2026-11-02");
      undated = await order("Undated");
      for (const [index, actor] of ["owner", "editor", "outsider"].entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.110.${5 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const cookie = response.headers["set-cookie"];
        sessions.set(
          actor,
          (Array.isArray(cookie) ? cookie : [cookie])
            .map((value) => value!.split(";")[0])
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

    function order(suffix: string, promisedDeliveryOn?: string) {
      return fixture.run(async (tx, scope) => {
        const offer = await sales.createOffer(tx, scope, {
          ...fixture.offerInput,
          externalKey: "synthetic-dispatch-" + suffix,
          snapshot: {
            ...fixture.offerInput.snapshot,
            recipient: {
              ...fixture.offerInput.snapshot.recipient,
              name: "Synthetic " + suffix,
            },
          },
        });
        await sales.acceptOffer(tx, scope, offer.id);
        const sale = await sales.createOrder(tx, scope, offer.id);
        if (!promisedDeliveryOn) return sale;
        const { workspaceId, projectId, userId } = scope;
        const externalKey = randomUUID();
        const { snapshot } = await tx.financeSaleOffer.findUniqueOrThrow({
          where: { id: offer.id },
          select: { snapshot: true },
        });
        if (
          !snapshot ||
          typeof snapshot !== "object" ||
          Array.isArray(snapshot)
        )
          throw new Error("Missing synthetic offer snapshot");
        await tx.salesOrderRevision.create({
          data: {
            workspaceId,
            projectId,
            id: randomUUID(),
            orderId: sale.id,
            revision: 2,
            expectedVersion: sale.version,
            kind: "amendment",
            reason: "Synthetic dispatch schedule",
            externalKey,
            requestHash: createHash("sha256").update(externalKey).digest("hex"),
            changes: { promisedDeliveryOn },
            createdBy: userId,
            document: {
              snapshot: { ...snapshot, promisedDeliveryOn },
              deliveryDetails: null,
              lineIds: sale.lines.map(({ id }) => id),
            },
          },
        });
        return { ...sale, orderRevision: 2 };
      });
    }

    function request(
      path = "",
      options: {
        actor?: string;
        projectId?: string;
        payload?: object;
      } = {},
    ) {
      const {
        actor = "owner",
        projectId = fixture.projectId,
        payload,
      } = options;
      return app.inject({
        method: payload ? "POST" : "GET",
        url: `/api/projects/${projectId}/finance/sales/dispatch-workspace${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: sessions.get(actor)!,
        },
        payload,
      });
    }

    async function success(response: ReturnType<typeof request>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      expect(result.headers["cache-control"]).toBe("private, no-store");
      return result.json();
    }

    it("searches and filters the full project and advances past empty pages", async () => {
      const first = salesDispatchPage.parse(
        await success(request("?pageSize=1")),
      );
      expect(first.items).toMatchObject([
        { orderId: earlier.id, status: "blocked", deliveryDate: "2026-10-19" },
      ]);
      expect(first.items[0]?.reasons).toContain("NO_RESERVATIONS");
      const second = salesDispatchPage.parse(
        await success(request("?pageSize=1&cursor=" + first.nextCursor)),
      );
      expect(second.items).toMatchObject([
        { orderId: later.id, deliveryDate: "2026-11-02" },
      ]);
      const third = salesDispatchPage.parse(
        await success(request("?pageSize=1&cursor=" + second.nextCursor)),
      );
      expect(third.items.map(({ orderId }) => orderId)).toEqual([undated.id]);
      expect(third.nextCursor).toBeNull();

      const filtered = salesDispatchPage.parse(
        await success(
          request("?q=Synthetic%20Later&from=2026-10-20&status=blocked"),
        ),
      );
      expect(filtered.items.map(({ orderId }) => orderId)).toEqual([later.id]);
      const empty = salesDispatchPage.parse(
        await success(request("?pageSize=1&status=ready")),
      );
      expect(empty.items).toEqual([]);
      expect(empty.nextCursor).toBe(first.nextCursor);
    });

    it("keeps a booked or labeled order open and attributes consolidated parcel quantities to their source order", async () => {
      const booked = await fixture.run(async (tx, s) => {
        const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
        const orders = [earlier, later];
        const id = randomUUID();
        const lines = orders.map((sale) => ({
          orderId: sale.id,
          orderRevision: sale.orderRevision,
          lineId: sale.lines[0]!.id,
          quantity: 2,
        }));
        await tx.financeDelivery.create({
          data: {
            ...tenant,
            id,
            orderId: earlier.id,
            orderRevision: earlier.orderRevision,
            externalKey: "SYNTHETIC-COMBINED",
            deliveredOn: new Date("2026-11-02"),
            destination: { kind: "delivery", country: "DE" },
            lines,
            requestHash: id,
          },
        });
        await tx.salesDeliverySource.createMany({
          data: orders.map((sale) => ({
            ...tenant,
            deliveryId: id,
            orderId: sale.id,
            orderRevision: sale.orderRevision,
            orderReference: sale.externalKey,
          })),
        });
        await tx.financeSaleLine.updateMany({
          where: { ...tenant, id: { in: lines.map(({ lineId }) => lineId) } },
          data: { delivered: 2 },
        });
        await tx.financeSaleOrder.updateMany({
          where: { ...tenant, id: { in: orders.map(({ id }) => id) } },
          data: { status: "closed" },
        });
        return { id, lines };
      });
      const details = async (id: string) =>
        salesDispatchDetail.parse(await success(request("/" + id)));
      const withNoShipment = await details(earlier.id);
      expect(withNoShipment.row).toMatchObject({
        status: "processing",
        shipmentState: "pending",
      });

      const ids = await fixture.run(async (tx, s) => {
        const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
        const [first, second] = booked.lines;
        const shipments = [
          {
            id: randomUUID(),
            status: "in_transit",
            lastEventAt: new Date("2026-11-03"),
            lines: [{ lineId: first!.lineId, quantity: 2 }],
          },
          {
            id: randomUUID(),
            status: "label_created",
            lines: [{ lineId: second!.lineId, quantity: 2 }],
          },
        ];
        await tx.financeShipment.createMany({
          data: shipments.map((shipment) => ({
            ...tenant,
            ...shipment,
            deliveryId: booked.id,
            companyId: fixture.companies.customerA!.id,
            carrier: "synthetic",
            service: "test",
            externalKey: shipment.id,
            providerReference: shipment.id,
            requestHash: shipment.id,
            parcel: fixture.parcel,
          })),
        });
        return shipments.map(({ id }) => id);
      });

      const sent = await details(earlier.id);
      expect(sent.row).toMatchObject({
        status: "shipped",
        shipmentState: "shipped",
      });
      expect(sent.lines[0]).toMatchObject({ delivered: 2, shipped: 2 });
      expect(sent.deliveries[0]?.shipments).toEqual([
        { id: ids[0], status: "in_transit" },
      ]);
      const labelOnly = await details(later.id);
      expect(labelOnly.row).toMatchObject({
        status: "processing",
        shipmentState: "pending",
      });
      expect(labelOnly.lines[0]).toMatchObject({ delivered: 2, shipped: 0 });
      expect(labelOnly.deliveries[0]?.shipments).toEqual([
        { id: ids[1], status: "label_created" },
      ]);

      const history = salesDispatchPage.parse(
        await success(request("?status=shipped")),
      );
      expect(history.items.map(({ orderId }) => orderId)).toEqual([earlier.id]);
      const orderIds = [later.id, randomUUID(), undated.id, earlier.id];
      const eligibility = salesDispatchEligibility.parse(
        await success(request("/eligibility", { payload: { orderIds } })),
      );
      expect(eligibility.items.map(({ action }) => action)).toEqual([
        "shipment",
        "unavailable",
        "blocked",
        "unavailable",
      ]);
      expect(eligibility.items[3]?.reasons).toEqual(["ORDER_CLOSED"]);
      expect(await details(later.id)).toEqual(labelOnly);
      await fixture.run((tx, s) =>
        tx.financeSaleOrder.update({
          where: {
            id: later.id,
            workspaceId: s.workspaceId,
            projectId: s.projectId,
          },
          data: { destination: { kind: "pickup", country: "DE" } },
        }),
      );
      expect(await details(later.id)).toEqual(labelOnly);
    });

    it("preserves exact stock-unit quantities when a carton is only partly handed over", async () => {
      const cartons = await order("Carton");
      const lineId = randomUUID();
      await fixture.run(async (tx, s) => {
        const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
        const deliveryId = randomUUID();
        const shipmentId = randomUUID();
        await tx.financeSaleLine.create({
          data: {
            ...tenant,
            id: lineId,
            orderId: cartons.id,
            position: 2,
            itemId: fixture.itemId,
            description: "Synthetic carton",
            quantity: 2,
            unitNet: "30.00",
            taxBasisPoints: 1900,
            delivered: 2,
            unitSnapshot: {
              unitCode: "carton",
              baseUnitCode: "piece",
              numerator: "3",
              denominator: "1",
              baseQuantity: 6,
            },
          },
        });
        await tx.financeDelivery.create({
          data: {
            ...tenant,
            id: deliveryId,
            orderId: cartons.id,
            externalKey: "SYNTHETIC-CARTONS",
            deliveredOn: new Date("2026-11-03"),
            lines: [{ lineId, quantity: 2 }],
            requestHash: deliveryId,
            destination: { kind: "delivery", country: "DE" },
          },
        });
        await tx.financeShipment.create({
          data: {
            ...tenant,
            id: shipmentId,
            deliveryId,
            companyId: fixture.companies.customerA!.id,
            carrier: "synthetic",
            service: "test",
            externalKey: shipmentId,
            providerReference: shipmentId,
            requestHash: shipmentId,
            parcel: fixture.parcel,
            lines: [{ lineId, quantity: 1 }],
            status: "in_transit",
            lastEventAt: new Date("2026-11-03"),
          },
        });
      });
      const detail = salesDispatchDetail.parse(
        await success(request("/" + cartons.id)),
      );
      expect(detail.row).toMatchObject({
        status: "processing",
        shipmentState: "partial",
      });
      expect(detail.lines.find((line) => line.lineId === lineId)).toMatchObject(
        {
          unit: "carton",
          delivered: 2,
          shipped: null,
          shippedBase: { quantity: 1, unit: "piece" },
        },
      );
    });

    it("protects the pilot toggle, module access, and cross-project detail and batch reads", async () => {
      expect(
        (await request("/" + earlier.id, { projectId: fixture.otherProjectId }))
          .statusCode,
      ).toBe(404);
      expect([403, 404]).toContain(
        (await request("", { actor: "outsider" })).statusCode,
      );
      const editor = fixture.people.editor!.id;
      const moduleRole = {
        projectId: fixture.projectId,
        userId: editor,
        moduleId: "logistics",
      };
      await authDb.projectMemberModuleRole.upsert({
        where: { projectId_userId_moduleId: moduleRole },
        create: {
          ...moduleRole,
          workspaceId: fixture.workspaceId,
          role: "none",
        },
        update: { role: "none" },
      });
      expect([403, 404]).toContain(
        (await request("", { actor: "editor" })).statusCode,
      );
      expect([403, 404]).toContain(
        (
          await request("/eligibility", {
            actor: "editor",
            payload: { orderIds: [earlier.id] },
          })
        ).statusCode,
      );
      vi.stubEnv("ORBIT_SALES_DISPATCH_WORKSPACE", "false");
      try {
        expect((await request()).statusCode).toBe(404);
        expect((await request("/" + earlier.id)).statusCode).toBe(404);
      } finally {
        vi.stubEnv("ORBIT_SALES_DISPATCH_WORKSPACE", "true");
      }
    });
  },
);
