import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { salesDocumentFlowView } from "../../../packages/schemas/src/sales-document-flow.ts";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  consolidatedDeliveryBookingView,
  consolidatedDeliveryOverviewView,
  consolidatedDeliveryPreviewView,
} from "../../../packages/schemas/src/sales-consolidated-delivery.ts";
import {
  salesDeliveryBookingView,
  salesDeliveryPreviewView,
} from "../../../packages/schemas/src/sales-delivery-assistant.ts";
import { salesRecordView } from "../../../packages/schemas/src/sales-record.ts";
import { salesDeliveryListView } from "../../../packages/schemas/src/sales-delivery-list.ts";
import { salesOrderListView } from "../../../packages/schemas/src/sales-order-list.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import { productRecallTrace as logisticsRecall } from "../src/modules/logistics/regulatory-recall-trace.ts";
import { productRecallTrace as salesRecall } from "../src/modules/sales/regulatory-recall-trace.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
} from "../src/modules/sales/service.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.14 combined delivery reads and Logistics handoff",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    let cookie: string;

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_LOGISTICS: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      app = await buildServer();
      fixture = await shippingFixture();
      const { email, password } = fixture.people.owner!;
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: "198.18.96.166",
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(response.statusCode, response.body).toBe(200);
      const headers = response.headers["set-cookie"];
      cookie = (Array.isArray(headers) ? headers : [headers])
        .map((value) => value!.split(";")[0])
        .join("; ");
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
      method: "GET" | "POST",
      path: string,
      payload?: object,
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}/finance${path}`,
        headers: { origin: process.env.APP_ORIGIN!, cookie },
        payload,
      });
    }

    async function okay(response: ReturnType<typeof call>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }

    async function denied(
      response: ReturnType<typeof call>,
      status: number,
      code: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      expect(result.json()).toMatchObject({ error: { code } });
    }

    async function order(reference: string, itemId: string, address: string) {
      return fixture.run(async (tx, s) => {
        const offer = await createOffer(tx, s, {
          ...fixture.offerInput,
          externalKey: reference,
          snapshot: {
            ...fixture.offerInput.snapshot,
            recipient: {
              name: fixture.parcel.recipient.name,
              address,
              country: "DE",
            },
            destination: { kind: "delivery", country: "DE" },
            lines: fixture.offerInput.snapshot.lines.map((line) => ({
              ...line,
              itemId,
              quantity: 2,
            })),
          },
        });
        await acceptOffer(tx, s, offer.id);
        return createOrder(tx, s, offer.id);
      });
    }

    it("hands off every booked line from one note with a complete frozen address and traces the non-anchor article", async () => {
      const address = "1 Test Street\n00000 Test City";
      const other = await fixture.run(async (tx, s) => {
        const stock = await createStockItem(tx, s, {
          sku: `AP14-${randomUUID()}`,
          variant: "Second source position",
          unit: "piece",
          location: "Test warehouse",
        });
        await moveStock(tx, s, stock.id, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 5,
          reason: "Synthetic second source receipt",
        });
        return stock;
      });
      const suffix = randomUUID();
      const first = await order(`AP14-A-${suffix}`, fixture.itemId, address);
      const second = await order(`AP14-B-${suffix}`, other.id, address);
      const a = first.lines[0]!.id;
      const b = second.lines[0]!.id;
      const proposal = {
        deliveredOn: new Date().toISOString().slice(0, 10),
        sources: [
          { orderId: first.id, lines: [{ lineId: a, quantity: 1 }] },
          { orderId: second.id, lines: [{ lineId: b, quantity: 2 }] },
        ],
      };
      const path = "/sales/consolidated-deliveries";
      const preview = consolidatedDeliveryPreviewView.parse(
        await okay(call("POST", `${path}/preview`, proposal)),
      );
      const booking = {
        ...proposal,
        externalKey: randomUUID(),
        approvalHash: preview.approvalHash,
        confirmed: true,
      };
      const delivery = consolidatedDeliveryBookingView.parse(
        await okay(call("POST", `${path}/book`, booking)),
      );
      expect(await okay(call("POST", `${path}/book`, booking))).toEqual(
        delivery,
      );

      for (const [order, onlyLine] of [
        [first, a],
        [second, b],
      ] as const) {
        const record = salesRecordView.parse(
          await okay(call("GET", `/sales/records/order/${order.id}`)),
        );
        expect(record.relatedDocuments).toEqual([
          expect.objectContaining({ id: delivery.id, kind: "delivery" }),
        ]);
        const legacyView = await okay(call("GET", `/sales/orders/${order.id}`));
        expect(legacyView.deliveries).toEqual([
          expect.objectContaining({
            id: delivery.id,
            lines: [expect.objectContaining({ lineId: onlyLine })],
          }),
        ]);
        const list = salesOrderListView.parse(
          await okay(
            call(
              "GET",
              `/sales/orders?q=${encodeURIComponent(order.externalKey)}`,
            ),
          ),
        );
        expect(list.items).toEqual([
          expect.objectContaining({
            id: order.id,
            deliveryStatus:
              order.id === first.id ? "partially_delivered" : "delivered",
          }),
        ]);
      }
      const graphPath = `/sales/orders/${second.id}/document-flow`;
      const flow = salesDocumentFlowView.parse(
        await okay(call("GET", graphPath)),
      );
      const to = `delivery:${delivery.id}`;
      expect(flow).toMatchObject({
        partial: false,
        deliveryStatus: "delivered",
      });
      expect(flow.edges.filter((edge) => edge.to === to)).toEqual(
        expect.arrayContaining([
          {
            from: `order:${first.id}`,
            to,
            positions: [
              expect.objectContaining({
                orderLineId: a,
                quantity: 1,
                orderRevision: first.orderRevision,
              }),
            ],
          },
          {
            from: `order:${second.id}`,
            to,
            positions: [
              expect.objectContaining({
                orderLineId: b,
                quantity: 2,
                orderRevision: second.orderRevision,
              }),
            ],
          },
        ]),
      );
      const selected = salesDocumentFlowView.parse(
        await okay(call("GET", `${graphPath}?lineId=${b}`)),
      );
      expect(selected.edges.filter((edge) => edge.to === to)).toEqual([
        {
          from: `order:${second.id}`,
          to,
          positions: [expect.objectContaining({ orderLineId: b, quantity: 2 })],
        },
      ]);
      const note = salesRecordView.parse(
        await okay(call("GET", `/sales/records/delivery/${delivery.id}`)),
      );
      expect(note.sources?.map(({ id }) => id)).toEqual(
        expect.arrayContaining([first.id, second.id]),
      );
      expect(note.lines).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: a,
            quantity: 1,
            source: expect.objectContaining({
              id: first.id,
              revision: first.orderRevision,
            }),
          }),
          expect.objectContaining({
            id: b,
            quantity: 2,
            source: expect.objectContaining({
              id: second.id,
              revision: second.orderRevision,
            }),
          }),
        ]),
      );
      const nonAnchor = note.source?.id === first.id ? second : first;
      const listed = salesDeliveryListView.parse(
        await okay(
          call(
            "GET",
            `/sales/deliveries?q=${encodeURIComponent(nonAnchor.externalKey)}`,
          ),
        ),
      );
      expect(listed.items).toEqual([
        expect.objectContaining({
          id: delivery.id,
          sources: expect.arrayContaining([
            expect.objectContaining({ orderId: first.id }),
            expect.objectContaining({ orderId: second.id }),
          ]),
        }),
      ]);
      await denied(
        call(
          "GET",
          `/sales/records/delivery/${delivery.id}`,
          undefined,
          fixture.otherProjectId,
        ),
        404,
        "NOT_FOUND",
      );

      const shipmentInput = {
        externalKey: `AP14-parcel-${suffix}`,
        deliveryId: delivery.id,
        carrier: "fixture-carrier",
        service: "test-parcel",
        parcel: fixture.parcel,
        lines: [
          { lineId: a, quantity: 1 },
          { lineId: b, quantity: 2 },
        ],
      };
      await denied(
        call("POST", "/shipping", {
          ...shipmentInput,
          parcel: {
            ...fixture.parcel,
            recipient: {
              ...fixture.parcel.recipient,
              street: "99 Conflicting street",
            },
          },
        }),
        409,
        "SHIPMENT_DESTINATION_MISMATCH",
      );
      await denied(
        call("POST", "/shipping", {
          ...shipmentInput,
          parcel: {
            ...fixture.parcel,
            recipient: { ...fixture.parcel.recipient, postalCode: "99999" },
          },
        }),
        409,
        "SHIPMENT_DESTINATION_MISMATCH",
      );
      const shipment = await okay(call("POST", "/shipping", shipmentInput));
      expect(shipment).toMatchObject({
        deliveryId: delivery.id,
        lines: shipmentInput.lines,
      });
      expect(await okay(call("POST", "/shipping", shipmentInput))).toEqual(
        shipment,
      );
      await denied(
        call("POST", "/shipping", {
          ...shipmentInput,
          externalKey: randomUUID(),
          lines: [{ lineId: b, quantity: 1 }],
        }),
        409,
        "SHIPMENT_QUANTITY_EXCEEDED",
      );
      const overview = await okay(call("GET", "/shipping"));
      expect(overview.deliveries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: delivery.id,
            lines: expect.arrayContaining(shipmentInput.lines),
          }),
        ]),
      );
      expect(
        await okay(call("GET", `/shipping/${shipment.id}/operation`)),
      ).toMatchObject({ action: "label" });

      const target = await fixture.run((tx) =>
        tx.financeStockItem.findUniqueOrThrow({
          where: {
            id: nonAnchor.id === second.id ? other.id : fixture.itemId,
          },
          select: { articleId: true },
        }),
      );
      for (const [reader, kind, id] of [
        [salesRecall, "delivery", delivery.id],
        [logisticsRecall, "shipment", shipment.id],
      ] as const) {
        const trace = await fixture.run((tx, s) =>
          reader(tx, s, [target.articleId]),
        );
        expect(trace.items).toEqual(
          expect.arrayContaining([expect.objectContaining({ kind, id })]),
        );
      }
    });

    it("declines incomplete shared legacy addresses before a combined booking and retains the single-note shipping path", async () => {
      const suffix = randomUUID();
      const first = await order(
        `AP14-incomplete-A-${suffix}`,
        fixture.itemId,
        "1 Test Street",
      );
      const second = await order(
        `AP14-incomplete-B-${suffix}`,
        fixture.itemId,
        "1 Test Street",
      );
      const orders = [first, second];
      const sources = orders.map((order) => ({
        orderId: order.id,
        lines: [{ lineId: order.lines[0]!.id, quantity: 1 }],
      }));
      const deliveredOn = new Date().toISOString().slice(0, 10);
      const base = "/sales/consolidated-deliveries";
      const overview = consolidatedDeliveryOverviewView.parse(
        await okay(
          call("POST", `${base}/overview`, {
            orderIds: orders.map(({ id }) => id),
          }),
        ),
      );
      expect(overview.groups).toEqual([]);
      expect(overview.orders).toEqual(
        orders.map((order) => ({
          orderId: order.id,
          orderReference: order.externalKey,
          unavailableCode: "CONSOLIDATED_DELIVERY_ADDRESS_REQUIRED",
        })),
      );
      const input = { deliveredOn, sources };
      await denied(
        call("POST", `${base}/preview`, input),
        409,
        "CONSOLIDATED_DELIVERY_ADDRESS_REQUIRED",
      );
      await denied(
        call("POST", `${base}/book`, {
          ...input,
          externalKey: randomUUID(),
          approvalHash: "0".repeat(64),
          confirmed: true,
        }),
        409,
        "CONSOLIDATED_DELIVERY_ADDRESS_REQUIRED",
      );
      for (const order of orders) {
        const record = await okay(call("GET", `/sales/orders/${order.id}`));
        expect(record.deliveries).toEqual([]);
        expect(record.lines[0]).toMatchObject({ delivered: 0 });
      }

      const assistant = `/sales/orders/${first.id}/delivery-assistant`;
      const single = { deliveredOn, lines: sources[0]!.lines };
      const preview = salesDeliveryPreviewView.parse(
        await okay(call("POST", `${assistant}/preview`, single)),
      );
      const delivery = salesDeliveryBookingView.parse(
        await okay(
          call("POST", `${assistant}/book`, {
            ...single,
            externalKey: randomUUID(),
            approvalHash: preview.approvalHash,
            confirmed: true,
          }),
        ),
      );
      const shipment = await okay(
        call("POST", "/shipping", {
          externalKey: `AP14-legacy-single-${suffix}`,
          deliveryId: delivery.id,
          carrier: "fixture-carrier",
          service: "test-parcel",
          parcel: fixture.parcel,
          lines: single.lines,
        }),
      );
      expect(shipment).toMatchObject({
        deliveryId: delivery.id,
        lines: single.lines,
      });
    });
  },
);
