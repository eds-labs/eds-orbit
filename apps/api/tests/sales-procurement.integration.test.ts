import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import type { PurchaseOrder } from "../../../packages/schemas/src/purchasing-orders.ts";
import {
  salesProcurementOptionsView,
  salesProcurementReference,
  salesProcurementView,
} from "../../../packages/schemas/src/sales-procurement.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
} from "../src/modules/sales/service.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const address = {
  name: "Synthetic warehouse",
  street: "1 Test Receiving Lane",
  postalCode: "10115",
  city: "Berlin",
  country: "DE",
};
const destination = { kind: "delivery", country: "DE" } as const;

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.16 native Sales procurement handoff",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    const cookies = new Map<string, string>();

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_SALES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_PURCHASING: "true",
        ORBIT_LOGISTICS: "true",
        ORBIT_FINANCE: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      const defaults = defaultEntitlements();
      setEntitlementsResolver((id) =>
        id === fixture?.workspaceId
          ? {
              ...defaults,
              modulesAllowed: new Set([
                ...defaults.modulesAllowed!,
                "purchasing",
                "logistics",
              ]),
              license: {
                ...defaults.license!,
                modules: {
                  ...defaults.license!.modules,
                  purchasing: "active",
                  logistics: "active",
                },
              },
            }
          : defaults,
      );
      app = await buildServer();
      fixture = await shippingFixture();
      await fixture.run(async (tx, { workspaceId, projectId }) => {
        await tx.projectModule.createMany({
          data: ["purchasing", "logistics"].map((moduleId) => ({
            workspaceId,
            projectId,
            moduleId,
            moduleVersion: "1.0.0",
            enabled: true,
          })),
          skipDuplicates: true,
        });
      });
      for (const [index, actor] of ["owner", "editor", "outsider"].entries()) {
        const { email, password } = fixture.people[actor]!;
        const result = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.92.${index + 10}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(result.statusCode, result.body).toBe(200);
        const headers = result.headers["set-cookie"];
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
      try {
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
      } finally {
        setEntitlementsResolver();
        vi.unstubAllEnvs();
      }
    });

    function request(
      method: "GET" | "POST",
      path: string,
      data?: object,
      actor = "owner",
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(actor)!,
        },
        ...(data && { payload: data }),
      });
    }
    async function okay<T>(response: ReturnType<typeof request>): Promise<T> {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json<T>();
    }
    async function rejects(
      response: ReturnType<typeof request>,
      status: number,
      code: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      expect(result.json()).toMatchObject({ error: { code } });
    }

    async function seed(quantity: number, received = 0) {
      const { order, stock, supplierPartner, articleId } = await fixture.run(
        async (tx, scope) => {
          const { workspaceId, projectId } = scope;
          const stock = await createStockItem(tx, scope, {
            sku: randomUUID(),
            variant: "Synthetic article",
            unit: "piece",
            location: "AP08 Procurement",
          });
          if (received)
            await moveStock(tx, scope, stock.id, {
              externalKey: randomUUID(),
              kind: "receipt",
              delta: received,
              reason: "Synthetic receipt",
            });
          const template = fixture.offerInput;
          const offer = await createOffer(tx, scope, {
            ...template,
            externalKey: randomUUID(),
            snapshot: {
              ...template.snapshot,
              destination,
              lines: [
                { ...template.snapshot.lines[0]!, itemId: stock.id, quantity },
              ],
            },
          });
          await acceptOffer(tx, scope, offer.id);
          const order = await createOrder(tx, scope, offer.id);
          const { articleId } = await tx.financeStockItem.findUniqueOrThrow({
            where: { id: stock.id },
            select: { articleId: true },
          });
          const supplierPartner = await tx.financeCounterparty.create({
            data: {
              id: randomUUID(),
              workspaceId,
              projectId,
              name: "Synthetic procurement supplier",
              normalizedName: randomUUID(),
            },
          });
          return { order, stock, supplierPartner, articleId };
        },
      );
      const { id: supplierId } = await okay<{ id: string }>(
        request("POST", "/purchasing/suppliers", {
          partnerId: supplierPartner.id,
        }),
      );
      const { id: sourceId, version } = await okay<{
        id: string;
        version: number;
      }>(
        request("POST", `/purchasing/suppliers/${supplierId}/sources`, {
          articleId,
          supplierSku: randomUUID(),
        }),
      );
      const pricePath = `/purchasing/suppliers/${supplierId}/sources/${sourceId}/prices`;
      const price = await okay<{ sourceVersion: number }>(
        request("POST", pricePath, {
          version,
          currency: "EUR",
          unitCode: "piece",
          net: "12.5",
          validFrom: "2026-01-01",
        }),
      );
      const lineId = order.lines[0]!.id;
      const path = `/finance/sales/orders/${order.id}/procurement`;
      return {
        order,
        path,
        lineId,
        action: `${path}/${lineId}`,
        stock,
        pricePath,
        price,
        sourceId,
      };
    }

    async function choose(action: string) {
      const reviewed = salesProcurementOptionsView.parse(
        await okay(request("GET", `${action}/options`)),
      );
      expect(reviewed.options).toHaveLength(1);
      const { approvalHash, sourceId, unitCode } = reviewed.options[0]!;
      return {
        reviewed,
        input: { requestId: randomUUID(), approvalHash, sourceId, unitCode },
      };
    }

    async function status(path: string) {
      return salesProcurementView.parse(await okay(request("GET", path)));
    }

    it("hands off the exact shortage once and follows the real order and receipt states", async () => {
      const { path, action, lineId, order, stock, sourceId } = await seed(6, 2);
      const { reviewed, input } = await choose(action);
      expect(reviewed).toMatchObject({
        warehouse: "AP08 Procurement",
        quantity: 4,
        destination,
        options: [{ sourceId, quantity: "4.000000", currency: "EUR" }],
      });
      expect(
        await fixture.run((tx) =>
          tx.purchasingOrderDraft.count({
            where: { salesOrderId: order.id },
          }),
        ),
      ).toBe(0);
      const [created, replay] = await Promise.all([
        okay(request("POST", action, input)),
        okay(request("POST", action, input)),
      ]);
      const ref = salesProcurementReference.parse(created);
      expect(replay).toEqual(ref);
      expect(ref).toMatchObject({
        status: "draft",
        orderId: null,
        number: null,
        lineId,
        quantity: "4.000000",
      });
      await rejects(
        request("POST", action, { ...input, requestId: randomUUID() }),
        409,
        "SALES_PROCUREMENT_ALREADY_REFERENCED",
      );
      await rejects(
        request("POST", action, { ...input, approvalHash: "0".repeat(64) }),
        409,
        "RETRY_CONFLICT",
      );
      const sourceDrafts = await fixture.run((tx) =>
        tx.purchasingOrderDraft.findMany({ where: { salesOrderId: order.id } }),
      );
      expect(sourceDrafts).toMatchObject([
        {
          id: ref.draftId,
          salesOrderLineId: lineId,
          salesDemand: {
            orderReference: order.externalKey,
            warehouse: "AP08 Procurement",
            itemId: stock.id,
            destination,
            quantity: 4,
            baseQuantity: 4,
          },
        },
      ]);
      const direct = `/fulfillment/dropshipping/sales/${order.id}`;
      expect(await okay(request("GET", direct))).toMatchObject({
        requestContext: {
          canRequest: false,
          blockReason: "procurement_handoff",
        },
      });
      await rejects(
        request("POST", direct, {
          requestId: randomUUID(),
          expectedVersion: order.version,
          address,
        }),
        409,
        "ORDER_PROCUREMENT_ALREADY_REFERENCED",
      );
      expect(
        await fixture.run((tx) =>
          tx.financeStockItem.findUnique({ where: { id: stock.id } }),
        ),
      ).toMatchObject({ onHand: 2, reserved: 0 });

      const issued = await okay<PurchaseOrder>(
        request("POST", `/purchasing/order-drafts/${ref.draftId}/issue`, {
          requestId: randomUUID(),
          shipTo: address,
        }),
      );
      expect((await status(path)).lines[0]?.reference).toMatchObject({
        orderId: issued.id,
        number: issued.number,
        status: "open",
      });
      for (const [quantity, state] of [
        ["1", "partial"],
        ["3", "completed"],
      ]) {
        await okay(
          request("POST", `/purchasing/orders/${issued.id}/receipts`, {
            requestId: randomUUID(),
            lines: [
              {
                orderLineId: issued.lines[0]!.id,
                stockPositionId: stock.id,
                quantity,
              },
            ],
          }),
        );
        expect((await status(path)).lines[0]?.reference?.status).toBe(state);
      }
      expect(await okay(request("POST", action, input))).toEqual(ref);
      const line = await fixture.run((tx) =>
        tx.financeSaleLine.findUniqueOrThrow({ where: { id: lineId } }),
      );
      expect(line.reserved.toString()).toBe("0");
      expect(line.delivered.toString()).toBe("0");
      expect((await status(path)).lines[0]?.need).toBe(6);
    });

    it("does not round shortage up to a supplier's minimum order quantity", async () => {
      const { action, order, pricePath, price } = await seed(5);
      const { input } = await choose(action);
      await okay(
        request("POST", pricePath, {
          version: price.sourceVersion,
          currency: "EUR",
          unitCode: "piece",
          net: "12.5",
          validFrom: "2026-01-01",
          conditions: { minOrderQuantity: "6" },
        }),
      );
      expect(await okay(request("GET", `${action}/options`))).toMatchObject({
        quantity: 5,
        options: [],
      });
      await rejects(
        request("POST", action, input),
        409,
        "SALES_PROCUREMENT_CHANGED",
      );
      expect(
        await fixture.run((tx) =>
          tx.purchasingOrderDraft.count({
            where: { salesOrderId: order.id },
          }),
        ),
      ).toBe(0);
    });

    it("rejects known stock, stale quotes, forged sources and foreign or revoked access", async () => {
      const { path, action, order, stock, pricePath, price } = await seed(5);
      const { input } = await choose(action);
      await rejects(
        request("GET", path, undefined, "outsider"),
        404,
        "NOT_FOUND",
      );
      await rejects(
        request("GET", path, undefined, "owner", fixture.otherProjectId),
        404,
        "NOT_FOUND",
      );
      await rejects(
        request("POST", action, { ...input, sourceId: randomUUID() }),
        409,
        "SALES_PROCUREMENT_CHANGED",
      );
      await okay(
        request("POST", pricePath, {
          version: price.sourceVersion,
          currency: "EUR",
          unitCode: "piece",
          net: "13.25",
          validFrom: "2026-01-01",
        }),
      );
      await rejects(
        request("POST", action, input),
        409,
        "SALES_PROCUREMENT_CHANGED",
      );
      const renewed = await choose(action);
      expect(Number(renewed.reviewed.options[0]?.unitNet)).toBe(13.25);
      await fixture.run(async (tx, scope) => {
        await moveStock(tx, scope, stock.id, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 5,
          reason: "Synthetic competing receipt",
        });
      });
      expect((await status(path)).lines[0]?.reason).toBe(
        "warehouse_stock_available",
      );
      await rejects(
        request("POST", action, renewed.input),
        409,
        "SALES_PROCUREMENT_CHANGED",
      );
      expect(
        await fixture.run((tx) =>
          tx.purchasingOrderDraft.count({ where: { salesOrderId: order.id } }),
        ),
      ).toBe(0);

      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId: fixture.workspaceId,
          projectId: fixture.projectId,
          userId: fixture.people.editor!.id,
          moduleId: "purchasing",
          role: "none",
        },
      });
      expect(await okay(request("GET", path, undefined, "editor"))).toEqual({
        purchasing: "none",
        canWrite: false,
        lines: [],
      });
      await rejects(
        request("POST", action, renewed.input, "editor"),
        403,
        "FORBIDDEN",
      );
      await fixture.run(async (tx, { workspaceId, projectId }) => {
        await tx.projectModule.updateMany({
          where: { workspaceId, projectId, moduleId: "purchasing" },
          data: { enabled: false },
        });
      });
      expect(await status(path)).toEqual({
        purchasing: "unavailable",
        canWrite: false,
        lines: [],
      });
      await rejects(
        request("GET", `${action}/options`),
        404,
        "PURCHASING_UNAVAILABLE",
      );
    });
  },
);
