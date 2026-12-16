import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  consolidatedDeliveryBookingView,
  consolidatedDeliveryOverviewView,
  consolidatedDeliveryPreviewView,
  type ConsolidatedDeliveryPreviewInput,
} from "../../../packages/schemas/src/sales-consolidated-delivery.ts";
import {
  salesDeliveryBookingView,
  salesDeliveryPreviewView,
} from "../../../packages/schemas/src/sales-delivery-assistant.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
} from "../src/modules/sales/service.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

type Actor = "owner" | "editor" | "outsider";
const today = new Date().toISOString().slice(0, 10);
const action = "/sales/consolidated-deliveries";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.14 Sales consolidated delivery",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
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
      for (const [index, actor] of (
        ["owner", "editor", "outsider"] as const
      ).entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${161 + index}`,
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

    function request(
      method: "GET" | "POST",
      path: string,
      payload?: object,
      actor: Actor = "owner",
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}/finance${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(actor)!,
        },
        payload,
      });
    }

    async function okay(response: ReturnType<typeof request>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }

    async function denied(
      response: ReturnType<typeof request>,
      status: number,
      code: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      expect(result.json()).toMatchObject({ error: { code } });
    }

    async function receive(itemId: string, delta: number) {
      await fixture.run((tx, s) =>
        moveStock(tx, s, itemId, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta,
          reason: "Synthetic consolidated delivery receipt",
        }),
      );
    }

    async function stock(onHand: number) {
      const { id } = await fixture.run((tx, s) =>
        createStockItem(tx, s, {
          sku: randomUUID(),
          variant: "Synthetic consolidated dispatch",
          unit: "piece",
          location: "AP08.14",
        }),
      );
      await receive(id, onHand);
      return id;
    }

    async function order(
      itemId: string,
      quantity: number,
      overrides: { address?: string; tax?: number } = {},
    ) {
      return fixture.run(async (tx, s) => {
        const template = fixture.offerInput;
        const offer = await createOffer(tx, s, {
          ...template,
          externalKey: randomUUID(),
          snapshot: {
            ...template.snapshot,
            recipient: {
              ...template.snapshot.recipient,
              address: overrides.address ?? "1 Test Street\n00000 Test City",
            },
            destination: { kind: "delivery", country: "DE" },
            lines: [
              {
                ...template.snapshot.lines[0]!,
                itemId,
                quantity,
                taxBasisPoints: overrides.tax ?? 1900,
              },
            ],
          },
        });
        await acceptOffer(tx, s, offer.id);
        return createOrder(tx, s, offer.id);
      });
    }

    type Order = Awaited<ReturnType<typeof order>>;

    function select(row: Order, quantity: number) {
      return {
        orderId: row.id,
        lines: [{ lineId: row.lines[0]!.id, quantity }],
      };
    }

    async function overview(orderIds: string[]) {
      return consolidatedDeliveryOverviewView.parse(
        await okay(request("POST", action + "/overview", { orderIds })),
      );
    }

    async function preview(
      input: ConsolidatedDeliveryPreviewInput,
      actor?: Actor,
    ) {
      return consolidatedDeliveryPreviewView.parse(
        await okay(request("POST", action + "/preview", input, actor)),
      );
    }

    async function book(
      input: ConsolidatedDeliveryPreviewInput,
      approvalHash: string,
      externalKey = randomUUID(),
    ) {
      return consolidatedDeliveryBookingView.parse(
        await okay(
          request("POST", action + "/book", {
            ...input,
            approvalHash,
            externalKey,
            confirmed: true,
          }),
        ),
      );
    }

    async function ledger(orderIds: string[]) {
      return fixture.run((tx) =>
        tx.financeStockMovement.findMany({
          where: { reason: { in: orderIds } },
          select: {
            kind: true,
            delta: true,
            reservedDelta: true,
            reason: true,
          },
          orderBy: [{ reason: "asc" }, { kind: "asc" }],
        }),
      );
    }

    it("books one document with exact source links and atomic stock, then replays once", async () => {
      const itemId = await stock(8);
      const a = await order(itemId, 5);
      const b = await order(itemId, 3);
      const orderIds = [a.id, b.id];
      const input = {
        deliveredOn: today,
        sources: [select(a, 2), select(b, 3)],
      };
      const options = await overview(orderIds);
      expect(options.groups).toMatchObject([{ orderIds, reasons: [] }]);
      const reviewed = await preview(input);
      expect(reviewed.orders).toHaveLength(2);
      expect(await ledger(orderIds)).toEqual([]);

      const key = randomUUID();
      const posted = await book(input, reviewed.approvalHash, key);
      expect(
        await book(
          { ...input, sources: [...input.sources].reverse() },
          reviewed.approvalHash,
          key,
        ),
      ).toEqual(posted);
      const sources = Object.fromEntries(
        posted.orders.map((source) => [source.orderId, source]),
      );
      expect(sources[a.id]).toMatchObject({
        revision: a.orderRevision,
        lines: [{ lineId: a.lines[0]!.id, quantity: 2, unit: "piece" }],
      });
      expect(sources[b.id]).toMatchObject({
        revision: b.orderRevision,
        lines: [{ lineId: b.lines[0]!.id, quantity: 3, unit: "piece" }],
      });
      expect(await ledger(orderIds)).toEqual(
        expect.arrayContaining([
          { reason: a.id, kind: "reservation", delta: 0, reservedDelta: 2 },
          { reason: a.id, kind: "delivery", delta: -2, reservedDelta: -2 },
          { reason: b.id, kind: "reservation", delta: 0, reservedDelta: 3 },
          { reason: b.id, kind: "delivery", delta: -3, reservedDelta: -3 },
        ]),
      );
      expect(await ledger(orderIds)).toHaveLength(4);

      const stored = await fixture.run(async (tx) => ({
        headers: await tx.financeDelivery.findMany({
          where: { externalKey: posted.reference },
        }),
        links: await tx.salesDeliverySource.findMany({
          where: { deliveryId: posted.id },
        }),
        stock: await tx.financeStockItem.findUnique({ where: { id: itemId } }),
        audits: await tx.inventoryProductOperationCheck.count({
          where: {
            referenceKind: "delivery",
            referenceId: posted.id,
            action: "dispatch",
          },
        }),
      }));
      expect(stored.headers).toHaveLength(1);
      expect(stored.links.map(({ orderId }) => orderId).sort()).toEqual(
        [...orderIds].sort(),
      );
      expect(stored.stock).toMatchObject({ onHand: 3, reserved: 0 });
      expect(stored.audits).toBe(1);

      const refreshedA = await okay(request("GET", `/sales/orders/${a.id}`));
      const refreshedB = await okay(request("GET", `/sales/orders/${b.id}`));
      expect(refreshedA).toMatchObject({
        status: "open",
        version: a.version + 1,
        lines: [{ outstanding: 3 }],
        deliveries: [{ id: posted.id }],
      });
      expect(refreshedB).toMatchObject({
        status: "closed",
        version: b.version + 1,
        lines: [{ outstanding: 0 }],
        deliveries: [{ id: posted.id }],
      });
      await denied(
        request("POST", action + "/book", {
          ...input,
          externalKey: key,
          approvalHash: reviewed.approvalHash,
          confirmed: true,
          sources: [select(a, 3), select(b, 3)],
        }),
        409,
        "RETRY_CONFLICT",
      );

      await denied(
        request("POST", `/sales/deliveries/${posted.id}/issue`, {
          issuerReleaseId: randomUUID(),
          issueDate: today,
          confirmed: true,
        }),
        409,
        "CONSOLIDATED_DELIVERY_REQUIRES_INVOICE_ALLOCATION",
      );
    });

    it("gives separate compatible groups and blocks foreign and incompatible sources", async () => {
      const itemId = await stock(8);
      const a = await order(itemId, 2);
      const b = await order(itemId, 2, {
        address: "2 Other Street\n00000 Test City",
        tax: 700,
      });
      const unknownOrderId = randomUUID();
      const options = await overview([a.id, b.id, unknownOrderId]);
      expect(options.groups).toHaveLength(2);
      for (const group of options.groups) {
        expect(group.orderIds).toHaveLength(1);
        expect(group.reasons).toEqual(
          expect.arrayContaining(["recipient", "address", "taxProfile"]),
        );
      }
      expect(
        options.orders.find(({ orderId }) => orderId === unknownOrderId),
      ).toEqual({ orderId: unknownOrderId, unavailableCode: "NOT_FOUND" });
      await denied(
        request("POST", action + "/preview", {
          deliveredOn: today,
          sources: [select(a, 2), select(b, 2)],
        }),
        409,
        "CONSOLIDATED_DELIVERY_INCOMPATIBLE",
      );
      await denied(
        request(
          "POST",
          action + "/preview",
          {
            deliveredOn: today,
            sources: [select(a, 2), select(b, 2)],
          },
          "owner",
          fixture.otherProjectId,
        ),
        404,
        "NOT_FOUND",
      );
      await denied(
        request(
          "POST",
          action + "/overview",
          { orderIds: [a.id, b.id] },
          "outsider",
        ),
        404,
        "NOT_FOUND",
      );
      expect(await ledger([a.id, b.id])).toEqual([]);
    });

    it("checks total stock, exact open quantities and the shared date before approving", async () => {
      const itemId = await stock(5);
      const a = await order(itemId, 4);
      const b = await order(itemId, 4);
      const options = await overview([a.id, b.id]);
      expect(
        options.orders.map(({ assistant }) => assistant?.lines[0]?.recommended),
      ).toEqual([4, 1]);
      await denied(
        request("POST", action + "/preview", {
          deliveredOn: today,
          sources: [select(a, 4), select(b, 4)],
        }),
        409,
        "DELIVERY_STOCK_UNAVAILABLE",
      );
      await denied(
        request("POST", action + "/preview", {
          deliveredOn: today,
          sources: [select(a, 5), select(b, 1)],
        }),
        409,
        "DELIVERY_QUANTITY_EXCEEDS_OUTSTANDING",
      );
      await denied(
        request("POST", action + "/preview", {
          deliveredOn: "2000-01-01",
          sources: [select(a, 1), select(b, 1)],
        }),
        409,
        "CONSOLIDATED_DELIVERY_DATE_INVALID",
      );

      const input = {
        deliveredOn: today,
        sources: [select(a, 2), select(b, 2)],
      };
      const reviewed = await preview(input);
      await receive(itemId, 1);
      await denied(
        request("POST", action + "/book", {
          ...input,
          approvalHash: reviewed.approvalHash,
          externalKey: randomUUID(),
          confirmed: true,
        }),
        409,
        "DELIVERY_PREVIEW_CHANGED",
      );
      expect(await ledger([a.id, b.id])).toEqual([]);
    });

    it("requires current Inventory write access for each combined stock source", async () => {
      const a = await order(await stock(3), 2);
      const b = await order(await stock(3), 2);
      const input = {
        deliveredOn: today,
        sources: [select(a, 2), select(b, 2)],
      };
      const reviewed = await preview(input, "editor");
      const role = {
        workspaceId: fixture.workspaceId,
        projectId: fixture.projectId,
        userId: fixture.people.editor!.id,
        moduleId: "inventory",
      };
      await authDb.projectMemberModuleRole.upsert({
        where: {
          projectId_userId_moduleId: {
            projectId: role.projectId,
            userId: role.userId,
            moduleId: role.moduleId,
          },
        },
        create: { ...role, role: "none" },
        update: { role: "none" },
      });
      await denied(
        request(
          "POST",
          action + "/book",
          {
            ...input,
            approvalHash: reviewed.approvalHash,
            externalKey: randomUUID(),
            confirmed: true,
          },
          "editor",
        ),
        404,
        "MODULE_NOT_AVAILABLE",
      );
      expect(await ledger([a.id, b.id])).toEqual([]);
    });

    it("retains the single-order legacy shape and prevents reusing its key for consolidation", async () => {
      const itemId = await stock(6);
      const a = await order(itemId, 3);
      const b = await order(itemId, 2);
      const path = `/sales/orders/${a.id}/delivery-assistant`;
      const legacy = { deliveredOn: today, lines: select(a, 1).lines };
      const approved = salesDeliveryPreviewView.parse(
        await okay(request("POST", path + "/preview", legacy)),
      );
      const key = randomUUID();
      const booking = {
        ...legacy,
        approvalHash: approved.approvalHash,
        externalKey: key,
        confirmed: true,
      };
      const posted = salesDeliveryBookingView.parse(
        await okay(request("POST", path + "/book", booking)),
      );
      expect(await okay(request("POST", path + "/book", booking))).toEqual(
        posted,
      );
      expect(
        await fixture.run((tx) =>
          tx.salesDeliverySource.count({
            where: { deliveryId: posted.id },
          }),
        ),
      ).toBe(0);
      const input = {
        deliveredOn: today,
        sources: [select(a, 2), select(b, 2)],
      };
      const reviewed = await preview(input);
      await denied(
        request("POST", action + "/book", {
          ...input,
          approvalHash: reviewed.approvalHash,
          externalKey: key,
          confirmed: true,
        }),
        409,
        "RETRY_CONFLICT",
      );
      expect(await ledger([a.id, b.id])).toHaveLength(2);
    });
  },
);
