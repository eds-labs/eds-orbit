import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { createStockItem } from "../src/modules/inventory/contract.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const fault = vi.hoisted(() => ({ failAllocationAudit: false }));
vi.mock("../src/shared.ts", async (importOriginal) => {
  const shared = await importOriginal<typeof import("../src/shared.ts")>();
  return {
    ...shared,
    audit: (...args: Parameters<typeof shared.audit>) => {
      if (fault.failAllocationAudit && args[2] === "sales.backlog.receipt.processed")
        throw new Error("Synthetic failure after booking the automatic allocation");
      return shared.audit(...args);
    },
  };
});


describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.15 automatic allocation from committed Inventory receipts",
  () => {
    type Actor = "owner" | "editor" | "viewer";
    let app: Awaited<ReturnType<typeof buildServer>>;
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let customerId: string;
    const cookies = new Map<Actor, string>();

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_SALES_AUTO_RESERVE_RECEIPTS: "false",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      })) vi.stubEnv(key, value);
      app = await buildServer();
      fixture = await shippingFixture();
      customerId = await fixture.run(async (tx, scope) => {
        const { counterpartyId } = await tx.crmCompany.findUniqueOrThrow({
          where: { id: fixture.companies.customerA!.id },
        });
        const customer = await tx.salesCustomerProfile.create({
          data: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            id: randomUUID(),
            partnerId: counterpartyId!,
            number: 985,
          },
        });
        return customer.id;
      });
      for (const [index, actor] of (["owner", "editor", "viewer"] as const).entries()) {
        const { email, password } = fixture.people[actor]!;
        const result = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${180 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(result.statusCode, result.body).toBe(200);
        const headers = result.headers["set-cookie"];
        cookies.set(actor, (Array.isArray(headers) ? headers : [headers])
          .map((header) => header!.split(";")[0]).join("; "));
      }
      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId: fixture.workspaceId,
          projectId: fixture.projectId,
          userId: fixture.people.editor!.id,
          moduleId: "sales",
          role: "none",
        },
      });
    });

    afterAll(async () => {
      await app?.close();
      if (fixture) {
        await authDb.workspace.deleteMany({ where: { id: fixture.workspaceId } });
        await authDb.user.deleteMany({
          where: { id: { in: Object.values(fixture.people).map(({ id }) => id) } },
        });
      }
      vi.unstubAllEnvs();
    });

    function post(path: string, payload: object, actor: Actor = "owner", projectId = fixture.projectId) {
      return app.inject({
        method: "POST",
        url: `/api/projects/${projectId}${path}`,
        headers: { origin: process.env.APP_ORIGIN!, cookie: cookies.get(actor)! },
        payload,
      });
    }

    async function okay<T>(request: ReturnType<typeof post>): Promise<T> {
      const result = await request;
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }

    async function stockItem() {
      const stock = await fixture.run((tx, scope) => createStockItem(tx, scope, {
        sku: `AP08-RECEIPT-${randomUUID()}`,
        variant: "Synthetic receipt allocation stock",
        unit: "piece",
        location: "Test warehouse",
      }));
      return stock.id;
    }

    async function releasedOrder(itemId: string, promisedDeliveryOn?: string) {
      const result = await okay<{ id: string }>(post("/finance/sales/order-drafts/save-and-release", {
        requestId: randomUUID(),
        draft: {
          id: randomUUID(),
          customerId,
          currency: "EUR",
          promisedDeliveryOn,
          address: {
            street: "1 Synthetic Receipt Lane", postalCode: "10115",
            city: "Berlin", countryCode: "DE",
          },
          lines: [{
            id: randomUUID(), itemId, unit: "piece", quantity: 4,
            description: "Synthetic allocation demand", unitNet: "30.00",
            taxBasisPoints: 1900,
          }],
        },
      }));
      return result.id;
    }

    function movement(itemId: string, delta: number, kind = "receipt", externalKey = randomUUID(), actor: Actor = "editor") {
      return post(`/inventory/items/${itemId}/movements`, {
        kind, delta, externalKey, reason: "Synthetic inbound stock",
      }, actor);
    }

    function reservations(orderIds: string[]) {
      return fixture.run(async (tx) => {
        const rows = await tx.financeSaleLine.findMany({
          where: { orderId: { in: orderIds } },
          select: { orderId: true, reserved: true },
        });
        return orderIds.map((id) => rows.find(({ orderId }) => orderId === id)!.reserved.toNumber());
      });
    }

    it("allocates short receipts by promised date, then oldest release, then undated orders", async () => {
      vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "true");
      const itemId = await stockItem();
      const undated = await releasedOrder(itemId);
      const later = await releasedOrder(itemId, "2027-01-20");
      const early = await releasedOrder(itemId, "2027-01-10");
      const earlyNext = await releasedOrder(itemId, "2027-01-10");
      const orders = [undated, later, early, earlyNext];
      expect(await reservations(orders)).toEqual([0, 0, 0, 0]);

      const unauthorised = await movement(itemId, 20, "receipt", randomUUID(), "viewer");
      expect(unauthorised.statusCode).toBe(403);
      expect(await reservations(orders)).toEqual([0, 0, 0, 0]);

      // The authorized Inventory editor has no Sales access, and cannot choose recipients.
      const key = randomUUID();
      const [receipt, retry] = await Promise.all([
        okay<{ id: string }>(movement(itemId, 7, "receipt", key)),
        okay<{ id: string }>(movement(itemId, 7, "receipt", key)),
      ]);
      expect(retry).toEqual(receipt);
      expect(await reservations(orders)).toEqual([0, 0, 4, 3]);

      await okay(movement(itemId, 8));
      expect(await reservations(orders)).toEqual([3, 4, 4, 4]);
      expect(await okay(movement(itemId, 7, "receipt", key))).toEqual(receipt);
      expect(await reservations(orders)).toEqual([3, 4, 4, 4]);
      await fixture.run(async (tx) => {
        expect(await tx.financeStockItem.findUniqueOrThrow({ where: { id: itemId } }))
          .toMatchObject({ onHand: 15, reserved: 15 });
        expect(await tx.financeStockMovement.count({ where: { itemId, kind: "receipt" } }))
          .toBe(2);
        expect(await tx.auditEvent.count({
          where: { action: "sales.backlog.receipt.processed", resourceId: receipt.id },
        })).toBe(1);
      });
    });


    it("keeps a failed allocation's receipt and can retry the exact posting without adding stock again", async () => {
      vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "true");
      const itemId = await stockItem();
      const orderId = await releasedOrder(itemId, "2027-01-03");
      const key = randomUUID();
      fault.failAllocationAudit = true;
      const posted = await okay<{ id: string }>(movement(itemId, 3, "receipt", key))
        .finally(() => { fault.failAllocationAudit = false; });
      expect(await reservations([orderId])).toEqual([0]);
      await fixture.run(async (tx) => {
        expect(await tx.financeStockItem.findUniqueOrThrow({ where: { id: itemId } }))
          .toMatchObject({ onHand: 3, reserved: 0 });
        expect(await tx.auditEvent.count({
          where: { action: "inventory.receipt.sales_allocation_failed", resourceId: posted.id },
        })).toBe(1);
      });

      expect(await okay(movement(itemId, 3, "receipt", key))).toEqual(posted);
      expect(await okay(movement(itemId, 3, "receipt", key))).toEqual(posted);
      expect(await reservations([orderId])).toEqual([3]);
      await fixture.run(async (tx) => {
        expect(await tx.financeStockItem.findUniqueOrThrow({ where: { id: itemId } }))
          .toMatchObject({ onHand: 3, reserved: 3 });
        expect(await tx.financeStockMovement.count({ where: { itemId, kind: "receipt" } }))
          .toBe(1);
      });
    });

    it("limits the allocation to the receipt and leaves non-receipt or disabled movements alone", async () => {
      const itemId = await stockItem();
      const orderId = await releasedOrder(itemId, "2027-02-01");
      vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "false");
      const originalKey = randomUUID();
      const previous = await okay(movement(itemId, 5, "receipt", originalKey));
      expect(await reservations([orderId])).toEqual([0]);

      vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "true");
      expect(await okay(movement(itemId, 5, "receipt", originalKey))).toEqual(previous);
      await okay(movement(itemId, 2, "adjustment"));
      await okay(movement(itemId, 1, "return"));
      expect(await reservations([orderId])).toEqual([0]);
      await okay(movement(itemId, 2));
      expect(await reservations([orderId])).toEqual([2]);
      expect(await fixture.run((tx) =>
        tx.financeStockItem.findUniqueOrThrow({ where: { id: itemId } })))
        .toMatchObject({ onHand: 10, reserved: 2 });
    });
  },
);
