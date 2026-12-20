import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import type { ShipmentParcelLines } from "../../../packages/schemas/src/logistics-parcel-lines.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import { parcelIsolationIssue } from "../src/modules/logistics/parcel-lines.ts";
import * as sales from "../src/modules/sales/service.ts";
import { createStockItem, moveStock } from "../src/modules/inventory/contract.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

it("honors dedicated whole-set packaging but refuses an isolated physical component in a mixed frozen set", () => {
  const parent = randomUUID();
  const component = randomUUID();
  const other = randomUUID();
  const frozen = {
    lineId: randomUUID(),
    description: "Synthetic set",
    unitCode: "piece",
    articleIds: [parent, component, other],
    physicalArticleIds: [component, other],
  };
  expect(parcelIsolationIssue([frozen], new Set([parent]))).toBeNull();
  expect(parcelIsolationIssue([frozen], new Set([component]))).toEqual({
    code: "PARCEL_SEPARATE_SET_COMPONENT",
    articleId: component,
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP04.10 native parcel capacity",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let f: Awaited<ReturnType<typeof shippingFixture>>;
    let cookie = "";
    let requestNo = 0;
    const call = (method: "GET" | "POST", path: string, payload?: object) =>
      app.inject({
        method,
        url: path.startsWith("/api/")
          ? path
          : `/api/projects/${f.projectId}/finance/shipping${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie,
          [CLIENT_IP_HEADER]: `198.18.39.${++requestNo}`,
        },
        ...(payload ? { payload } : {}),
      });
    const result = async <T>(request: ReturnType<typeof call>): Promise<T> => {
      const response = await request;
      expect(response.statusCode, response.body).toBe(200);
      return response.json();
    };

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_FINANCE: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      f = await shippingFixture();
      app = await buildServer();
      const { email, password } = f.people.owner!;
      const signIn = await call("POST", "/api/auth/sign-in/email", {
        email,
        password,
      });
      expect(signIn.statusCode).toBe(200);
      const header = signIn.headers["set-cookie"];
      cookie = (Array.isArray(header) ? header : [header])
        .map((value) => value!.split(";")[0])
        .join("; ");
    }, 30_000);

    afterAll(async () => {
      await app?.close();
      if (f) await authDb.workspace.delete({ where: { id: f.workspaceId } });
      await closeDatabase();
    });

    async function deliverQuantities(secondLine: boolean) {
      return f.run(async (tx, scope) => {
        const row = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: f.itemId },
        });
        await moveStock(tx, scope, row.id, {
          kind: "receipt",
          externalKey: randomUUID(),
          reason: "Synthetic dispatch quantity",
          delta: 10,
        });
        const base = f.offerInput.snapshot.lines[0]!;
        const lines = [{ ...base, quantity: 6 }];
        if (secondLine) {
          const second = await createStockItem(tx, scope, {
            sku: randomUUID(),
            variant: "Other",
            location: "Test warehouse",
            unit: "piece",
          });
          await moveStock(tx, scope, second.id, {
            kind: "receipt",
            externalKey: randomUUID(),
            reason: "Synthetic second quantity",
            delta: 1,
          });
          lines.push({
            ...base,
            description: "Other item",
            itemId: second.id,
            quantity: 1,
          });
          await tx.inventoryArticleLogistics.create({
            data: {
              id: randomUUID(),
              workspaceId: scope.workspaceId,
              projectId: scope.projectId,
              articleId: row.articleId,
              updatedBy: scope.userId,
              separatelyShipped: true,
            },
          });
        }
        const offer = await sales.createOffer(tx, scope, {
          ...f.offerInput,
          externalKey: randomUUID(),
          snapshot: { ...f.offerInput.snapshot, lines },
        });
        await sales.acceptOffer(tx, scope, offer.id);
        const order = await sales.createOrder(tx, scope, offer.id);
        const selected = order.lines.map((line, index) => ({
          lineId: line.id,
          quantity: lines[index]!.quantity,
        }));
        await sales.reserve(tx, scope, order.id, {
          externalKey: randomUUID(),
          lines: selected,
        });
        const delivery = await sales.deliver(tx, scope, order.id, {
          externalKey: randomUUID(),
          lines: selected,
          deliveredOn: "2026-11-29",
        });
        return { id: delivery.id, selected };
      });
    }

    function parcel(
      deliveryId: string,
      lines: { lineId: string; quantity: number }[],
    ) {
      return {
        externalKey: randomUUID(),
        deliveryId,
        lines,
        parcel: f.parcel,
        carrier: "fixture-carrier",
        service: "test-parcel",
      };
    }

    it("allocates delivery six to parcels four and two, rejecting extras and preserving native stock", async () => {
      const delivery = await deliverQuantities(false);
      const { lineId } = delivery.selected[0]!;
      const path = `/deliveries/${delivery.id}/parcel-lines`;
      const stockBefore = await f.run((tx) =>
        tx.financeStockItem.findUniqueOrThrow({ where: { id: f.itemId } }),
      );
      const movementsBefore = await f.run((tx) =>
        tx.financeStockMovement.count(),
      );
      expect(
        await result<ShipmentParcelLines>(call("GET", path)),
      ).toMatchObject({
        items: [
          {
            lineId,
            deliveredQuantity: 6,
            remainingQuantity: 6,
            assignedQuantity: 0,
          },
        ],
      });
      const first = parcel(delivery.id, [{ lineId, quantity: 4 }]);
      const second = parcel(delivery.id, [{ lineId, quantity: 2 }]);
      const [saved] = await Promise.all([
        result(call("POST", "", first)),
        result(call("POST", "", second)),
      ]);
      expect(await result(call("POST", "", first))).toEqual(saved);
      expect(
        await result<ShipmentParcelLines>(call("GET", path)),
      ).toMatchObject({
        items: [
          {
            lineId,
            deliveredQuantity: 6,
            remainingQuantity: 0,
            assignedQuantity: 6,
          },
        ],
      });
      const third = await call(
        "POST",
        "",
        parcel(delivery.id, [{ lineId, quantity: 1 }]),
      );
      expect(third.statusCode).toBe(409);
      expect(third.json()).toMatchObject({
        error: { code: "SHIPMENT_QUANTITY_EXCEEDED" },
      });
      expect(
        await f.run((tx) =>
          tx.financeStockItem.findUniqueOrThrow({ where: { id: f.itemId } }),
        ),
      ).toEqual(stockBefore);
      expect(await f.run((tx) => tx.financeStockMovement.count())).toBe(
        movementsBefore,
      );
    });

    it("provides the dedicated line flag and rejects a mixed parcel before reserving any delivery capacity", async () => {
      const delivery = await deliverQuantities(true);
      const path = `/deliveries/${delivery.id}/parcel-lines`;
      const { items } = await result<ShipmentParcelLines>(call("GET", path));
      expect(
        items.filter(({ separatelyShipped }) => separatelyShipped),
      ).toHaveLength(1);
      expect(
        items.every(({ assignedQuantity }) => assignedQuantity === 0),
      ).toBe(true);
      const flagged = items.find(({ separatelyShipped }) => separatelyShipped)!;
      const duplicate = await call(
        "POST",
        "",
        parcel(delivery.id, [
          { lineId: flagged.lineId, quantity: 1 },
          { lineId: flagged.lineId.toUpperCase(), quantity: 1 },
        ]),
      );
      expect(duplicate.statusCode).toBe(422);
      const mixed = await call(
        "POST",
        "",
        parcel(delivery.id, delivery.selected),
      );
      expect(mixed.statusCode).toBe(409);
      expect(mixed.json()).toMatchObject({
        error: { code: "PARCEL_SEPARATE_ARTICLE_REQUIRED" },
      });
      expect(await result(call("GET", path))).toEqual({ items });
      await result(
        call(
          "POST",
          "",
          parcel(delivery.id, [{ lineId: flagged.lineId, quantity: 2 }]),
        ),
      );
    });
  },
);
