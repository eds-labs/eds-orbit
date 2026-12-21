import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  salesDeliveryAssistantView,
  salesDeliveryBookingView,
  salesDeliveryPreviewView,
  type SalesDeliveryPreviewInput,
} from "../../../packages/schemas/src/sales-delivery-assistant.ts";
import {
  createArticle,
  patchArticle,
} from "../src/modules/inventory/articles.ts";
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
const today = "2026-12-12";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.12 Sales delivery assistant",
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
          remoteAddress: `198.18.96.${131 + index}`,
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
    ) {
      return app.inject({
        method,
        url: `/api/projects/${fixture.projectId}/finance/sales${path}`,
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
          reason: "Synthetic delivery assistant receipt",
        }),
      );
    }

    async function stock(onHand: number) {
      const position = await fixture.run((tx, s) =>
        createStockItem(tx, s, {
          sku: randomUUID(),
          variant: "Synthetic dispatch",
          unit: "piece",
          location: "AP08.12",
        }),
      );
      await receive(position.id, onHand);
      return position.id;
    }

    async function order(
      source: Array<{
        itemId?: string;
        unitCode?: string;
        quantity: number | string;
      }>,
    ) {
      const row = await fixture.run(async (tx, s) => {
        const initial = fixture.offerInput;
        const offer = await createOffer(tx, s, {
          ...initial,
          externalKey: randomUUID(),
          snapshot: {
            ...initial.snapshot,
            destination: { kind: "delivery", country: "DE" },
            lines: source.map((line) => ({
              ...line,
              description: "Synthetic delivery item",
              unitNet: "20.00",
              taxBasisPoints: 1900,
            })),
          },
        });
        await acceptOffer(tx, s, offer.id);
        return createOrder(tx, s, offer.id);
      });
      return {
        id: row.id,
        lines: row.lines,
        path: `/orders/${row.id}/delivery-assistant`,
      };
    }

    async function ledger(orderId: string) {
      return fixture.run((tx) =>
        tx.financeStockMovement.findMany({
          where: { reason: orderId },
          orderBy: { kind: "asc" },
          select: { kind: true, delta: true, reservedDelta: true },
        }),
      );
    }

    async function preview(
      path: string,
      lines: SalesDeliveryPreviewInput["lines"],
      deliveredOn = today,
    ) {
      const input = { deliveredOn, lines };
      const view = salesDeliveryPreviewView.parse(
        await okay(request("POST", path + "/preview", input)),
      );
      return { view, input };
    }

    function payload(proposal: Awaited<ReturnType<typeof preview>>) {
      return {
        ...proposal.input,
        externalKey: randomUUID(),
        approvalHash: proposal.view.approvalHash,
        confirmed: true,
      };
    }

    it("books six available units from ten, replays once and fulfils exactly the remainder", async () => {
      const itemId = await stock(6);
      const current = await order([{ itemId, quantity: 10 }]);
      const lineId = current.lines[0]!.id;
      const view = salesDeliveryAssistantView.parse(
        await okay(request("GET", current.path)),
      );
      expect(view.lines).toMatchObject([
        { lineId, outstanding: 10, reserved: 0, available: 6, recommended: 6 },
      ]);
      const first = await preview(current.path, [{ lineId, quantity: 6 }]);
      expect(first.view.orderRevision).toBe(1);
      expect(first.view.lines).toMatchObject([
        {
          quantity: 6,
          additionalReservation: 6,
          remaining: 4,
          stockLocations: [expect.any(String)],
        },
      ]);
      expect(await ledger(current.id)).toEqual([]);
      const approved = payload(first);
      const response = await Promise.all([
        okay(request("POST", current.path + "/book", approved)),
        okay(request("POST", current.path + "/book", approved)),
      ]);
      const booked = salesDeliveryBookingView.parse(response[0]);
      expect(response[1]).toEqual(booked);
      expect(booked).toMatchObject({
        orderId: current.id,
        orderRevision: 1,
        deliveredOn: today,
        reference: `DLV-${approved.externalKey.toUpperCase()}`,
        lines: [{ lineId, quantity: 6 }],
      });
      await denied(
        request("POST", current.path + "/book", {
          ...approved,
          deliveredOn: "2026-12-13",
        }),
        409,
        "RETRY_CONFLICT",
      );
      expect(await ledger(current.id)).toEqual([
        { kind: "delivery", delta: -6, reservedDelta: -6 },
        { kind: "reservation", delta: 0, reservedDelta: 6 },
      ]);
      const remainder = salesDeliveryAssistantView.parse(
        await okay(request("GET", current.path)),
      );
      expect(remainder.lines).toMatchObject([
        { lineId, outstanding: 4, reserved: 0, available: 0, recommended: 0 },
      ]);
      await receive(itemId, 4);
      const last = await preview(current.path, [{ lineId, quantity: 4 }]);
      expect(last.view.lines[0]?.remaining).toBe(0);
      await okay(request("POST", current.path + "/book", payload(last)));
      expect(
        await fixture.run((tx) =>
          tx.financeSaleOrder.findUnique({
            where: { id: current.id },
            select: { status: true },
          }),
        ),
      ).toEqual({ status: "closed" });
      expect(
        await okay(request("POST", current.path + "/book", approved)),
      ).toEqual(booked);
      expect(
        (await ledger(current.id)).filter(({ kind }) => kind === "delivery"),
      ).toHaveLength(2);
    });

    it("considers shared availability collectively while binding each reviewed stock version", async () => {
      const itemId = await stock(6);
      const current = await order([
        { itemId, quantity: 5 },
        { itemId, quantity: 5 },
      ]);
      const [first, second] = current.lines;
      const view = salesDeliveryAssistantView.parse(
        await okay(request("GET", current.path)),
      );
      expect(view.lines.map(({ recommended }) => recommended)).toEqual([5, 1]);
      await denied(
        request("POST", current.path + "/preview", {
          deliveredOn: today,
          lines: [
            { lineId: first!.id, quantity: 4 },
            { lineId: second!.id, quantity: 3 },
          ],
        }),
        409,
        "DELIVERY_STOCK_UNAVAILABLE",
      );
      const reviewed = await preview(current.path, [
        { lineId: second!.id, quantity: 4 },
      ]);
      await receive(itemId, 1);
      await denied(
        request("POST", current.path + "/book", payload(reviewed)),
        409,
        "DELIVERY_PREVIEW_CHANGED",
      );
      expect(await ledger(current.id)).toEqual([]);
    });

    it("projects exact pinned commercial units and reserves integral base stock", async () => {
      const itemId = await fixture.run(async (tx, s) => {
        const article = await createArticle(tx, s, {
          sku: randomUUID(),
          name: "Synthetic dispatch ratio",
          baseUnitCode: "piece",
          location: "AP08.12",
          activate: true,
        });
        await patchArticle(tx, s, article.id, {
          version: article.version,
          units: [
            {
              unitCode: "carton",
              roles: ["sale"],
              numerator: "3",
              denominator: "2",
            },
          ],
        });
        return article.positions[0]!.id;
      });
      await receive(itemId, 5);
      const current = await order([
        { itemId, unitCode: "carton", quantity: 4 },
      ]);
      const lineId = current.lines[0]!.id;
      const view = salesDeliveryAssistantView.parse(
        await okay(request("GET", current.path)),
      );
      expect(view.lines).toMatchObject([
        { unit: "carton", available: 2, recommended: 2, outstanding: 4 },
      ]);
      await denied(
        request("POST", current.path + "/preview", {
          deliveredOn: today,
          lines: [{ lineId, quantity: "3.333333" }],
        }),
        422,
        "NONREPRESENTABLE_INTEGER_BASE_QUANTITY",
      );
      await denied(
        request("POST", current.path + "/preview", {
          deliveredOn: today,
          destination: { kind: "service", country: "DE" },
          lines: [{ lineId, quantity: 2 }],
        }),
        409,
        "ORDER_PHYSICAL_DESTINATION_REQUIRED",
      );
      const reviewed = await preview(current.path, [{ lineId, quantity: 2 }]);
      await okay(request("POST", current.path + "/book", payload(reviewed)));
      expect(await ledger(current.id)).toMatchObject([
        { kind: "delivery", delta: -3, reservedDelta: -3 },
        { kind: "reservation", delta: 0, reservedDelta: 3 },
      ]);
    });

    it("denies scoped and revoked Inventory access without changing the order or stock", async () => {
      const itemId = await stock(4);
      const current = await order([{ itemId, quantity: 4 }]);
      const input = {
        deliveredOn: today,
        lines: [{ lineId: current.lines[0]!.id, quantity: 4 }],
      };
      await denied(
        request("GET", current.path, undefined, "outsider"),
        404,
        "NOT_FOUND",
      );
      await denied(
        request("POST", current.path + "/preview", {
          ...input,
          lines: [{ lineId: randomUUID(), quantity: 4 }],
        }),
        404,
        "NOT_FOUND",
      );
      const reviewed = salesDeliveryPreviewView.parse(
        await okay(request("POST", current.path + "/preview", input, "editor")),
      );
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
          current.path + "/book",
          payload({ view: reviewed, input }),
          "editor",
        ),
        404,
        "MODULE_NOT_AVAILABLE",
      );
      expect(await ledger(current.id)).toEqual([]);
    });

    it("fulfils an open service on a mixed order without Inventory", async () => {
      const itemId = await stock(4);
      const current = await order([{ itemId, quantity: 4 }, { quantity: 2 }]);
      const inventory = {
        workspaceId: fixture.workspaceId,
        projectId: fixture.projectId,
        moduleId: "inventory",
      };
      await fixture.run((tx) =>
        tx.projectModule.upsert({
          where: { workspaceId_projectId_moduleId: inventory },
          create: { ...inventory, enabled: false, moduleVersion: "2.0.0" },
          update: { enabled: false },
        }),
      );
      try {
        const view = salesDeliveryAssistantView.parse(
          await okay(request("GET", current.path)),
        );
        expect(view.lines).toMatchObject([
          { physical: true, available: null, recommended: 0 },
          { physical: false, available: null, recommended: 2 },
        ]);
        const service = await preview(current.path, [
          { lineId: current.lines[1]!.id, quantity: 2 },
        ]);
        await okay(request("POST", current.path + "/book", payload(service)));
        expect(await ledger(current.id)).toEqual([]);
        const after = salesDeliveryAssistantView.parse(
          await okay(request("GET", current.path)),
        );
        expect(after.lines).toMatchObject([{ physical: true, outstanding: 4 }]);
      } finally {
        await fixture.run((tx) =>
          tx.projectModule.update({
            where: { workspaceId_projectId_moduleId: inventory },
            data: { enabled: true },
          }),
        );
      }
    });
  },
);
