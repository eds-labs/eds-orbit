import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  salesPickListConfirmView,
  salesPickListPreviewView,
} from "../../../packages/schemas/src/sales-pick-list.ts";
import { moveStock } from "../src/modules/inventory/contract.ts";
import * as sales from "../src/modules/sales/contract.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

type Actor = "owner" | "viewer" | "outsider";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP04.04 Sales pick list",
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
      }))
        vi.stubEnv(key, value);
      app = await buildServer();
      fixture = await shippingFixture();
      for (const [index, actor] of (
        ["owner", "viewer", "outsider"] as const
      ).entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${151 + index}`,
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

    function pick(
      orderId: string,
      action: "preview" | "confirm" | "active" | "cancel",
      payload: object | undefined,
      actor: Actor = "owner",
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method: action === "active" ? "GET" : "POST",
        url: `/api/projects/${projectId}/finance/sales/orders/${orderId}/pick-list/${action}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(actor)!,
        },
        payload,
      });
    }

    async function reservedOrder(physical: number) {
      return fixture.run(async (tx, scope) => {
        const offer = await sales.createOffer(tx, scope, {
          ...fixture.offerInput,
          externalKey: randomUUID(),
          snapshot: {
            ...fixture.offerInput.snapshot,
            lines: [
              { ...fixture.offerInput.snapshot.lines[0]!, quantity: physical },
              {
                description: "Synthetic non-stock service",
                quantity: 1,
                unitNet: "5.00",
                taxBasisPoints: 1900,
                categoryId: fixture.categoryId,
              },
            ],
          },
        });
        await sales.acceptOffer(tx, scope, offer.id);
        const order = await sales.createOrder(tx, scope, offer.id);
        if (physical) {
          await moveStock(tx, scope, fixture.itemId, {
            kind: "receipt",
            externalKey: randomUUID(),
            delta: physical,
            reason: "Synthetic physical stock",
          });
          await sales.reserve(tx, scope, order.id, {
            externalKey: randomUUID(),
            lines: [{ lineId: order.lines[0]!.id, quantity: physical }],
          });
        }
        return order;
      });
    }

    async function snapshot(orderId: string) {
      return fixture.run(async (tx) => ({
        stock: await tx.financeStockItem.findUniqueOrThrow({
          where: { id: fixture.itemId },
        }),
        movements: await tx.financeStockMovement.count({
          where: { itemId: fixture.itemId },
        }),
        lines: await tx.financeSaleLine.findMany({
          where: { orderId },
          orderBy: { position: "asc" },
        }),
      }));
    }

    it("confirms a partial pick idempotently without moving stock and exposes the remainder after a single native delivery", async () => {
      const order = await reservedOrder(10);
      const lineId = order.lines[0]!.id;
      const lines = [{ lineId, quantity: 4 }];
      const response = await pick(order.id, "preview", { lines });
      expect(response.statusCode, response.body).toBe(200);
      const preview = salesPickListPreviewView.parse(response.json());
      expect(preview.lines).toEqual([{ lineId, quantity: "4" }]);
      const plannedDemand = () => fixture.run(async (tx, scope) => {
        const stock = await tx.financeStockItem.findUniqueOrThrow({ where: { id: fixture.itemId } });
        return sales.readInventoryPlanningSales(tx, scope, {
          articleId: stock.articleId,
          warehouseId: preview.groups[0]!.warehouseId,
          from: new Date("2026-12-20"),
          until: new Date("2026-12-21"),
        });
      });
      expect(await plannedDemand()).toEqual({ unreserved: 0, sold: 0, returned: 0 });
      expect(preview.groups).toEqual([
        expect.objectContaining({
          warehouseId: expect.any(String),
          binId: expect.any(String),
          positions: [
            expect.objectContaining({
              itemId: fixture.itemId,
              quantity: "4",
              traceId: null,
            }),
          ],
        }),
      ]);

      const before = await snapshot(order.id);
      const request = {
        requestId: randomUUID(),
        previewToken: preview.previewToken,
        lines,
      };
      const [first, retry] = await Promise.all([
        pick(order.id, "confirm", request),
        pick(order.id, "confirm", request),
      ]);
      expect(first.statusCode, first.body).toBe(200);
      expect(retry.statusCode, retry.body).toBe(200);
      expect(retry.json()).toEqual(first.json());
      expect(salesPickListConfirmView.parse(first.json()).plan).toEqual(
        preview,
      );
      expect(await snapshot(order.id)).toEqual(before);
      const active = await pick(order.id, "active", undefined);
      expect(active.statusCode, active.body).toBe(200);
      expect(active.json()).toMatchObject({
        active: { id: first.json().id, lines: [{ lineId, quantity: 4 }] },
        canCancel: true,
      });

      const duplicate = await pick(order.id, "confirm", {
        ...request,
        requestId: randomUUID(),
      });
      expect(duplicate.statusCode, duplicate.body).toBe(409);
      expect(duplicate.json()).toMatchObject({
        error: { code: "PICK_LIST_ALREADY_CONFIRMED" },
      });
      const mismatch = await pick(order.id, "confirm", {
        ...request,
        lines: [{ lineId, quantity: 6 }],
      });
      expect(mismatch.statusCode, mismatch.body).toBe(409);
      expect(mismatch.json()).toMatchObject({
        error: { code: "RETRY_CONFLICT" },
      });

      // A changed selection and an unrelated physical receipt still use the
      // outstanding native reservation and must not reopen this pick.
      await fixture.run((tx, scope) =>
        moveStock(tx, scope, fixture.itemId, {
          kind: "receipt",
          externalKey: randomUUID(),
          delta: 1,
          reason: "Synthetic unrelated stock receipt",
        }),
      );
      const overlap = await pick(order.id, "preview", {});
      expect(overlap.statusCode, overlap.body).toBe(200);
      const overlapConfirmation = await pick(order.id, "confirm", {
        requestId: randomUUID(),
        previewToken: salesPickListPreviewView.parse(overlap.json())
          .previewToken,
      });
      expect(overlapConfirmation.statusCode, overlapConfirmation.body).toBe(
        409,
      );
      expect(overlapConfirmation.json()).toMatchObject({
        error: { code: "PICK_LIST_ALREADY_CONFIRMED" },
      });

      const delivery = {
        externalKey: randomUUID(),
        deliveredOn: "2026-12-20",
        lines,
      };
      const beforeDelivery = await snapshot(order.id);
      const [shipped, replay] = await Promise.all([
        fixture.run((tx, scope) =>
          sales.deliver(tx, scope, order.id, delivery),
        ),
        fixture.run((tx, scope) =>
          sales.deliver(tx, scope, order.id, delivery),
        ),
      ]);
      expect(shipped.id).toBe(replay.id);
      const after = await snapshot(order.id);
      expect(after.stock.onHand).toBe(beforeDelivery.stock.onHand - 4);
      expect(after.stock.reserved).toBe(beforeDelivery.stock.reserved - 4);
      expect(after.movements).toBe(beforeDelivery.movements + 1);
      const completedPick = await pick(order.id, "active", undefined);
      expect(completedPick.statusCode, completedPick.body).toBe(200);
      expect(completedPick.json()).toMatchObject({ active: null });
      expect(await plannedDemand()).toEqual({ unreserved: 0, sold: 4, returned: 0 });

      const rest = await pick(order.id, "preview", {});
      expect(rest.statusCode, rest.body).toBe(200);
      expect(salesPickListPreviewView.parse(rest.json()).lines).toEqual([
        { lineId, quantity: "6" },
      ]);
      const stale = await pick(order.id, "confirm", {
        ...request,
        requestId: randomUUID(),
      });
      expect(stale.statusCode, stale.body).toBe(409);
      expect(stale.json()).toMatchObject({
        error: { code: "PICK_LIST_STALE" },
      });
      const historicalRetry = await pick(order.id, "confirm", request);
      expect(historicalRetry.json()).toEqual(first.json());
      const restConfirmation = await pick(order.id, "confirm", {
        requestId: randomUUID(),
        previewToken: salesPickListPreviewView.parse(rest.json()).previewToken,
      });
      expect(restConfirmation.statusCode, restConfirmation.body).toBe(200);
      expect(
        salesPickListConfirmView.parse(restConfirmation.json()).plan.lines,
      ).toEqual([{ lineId, quantity: "6" }]);
      expect(await snapshot(order.id)).toEqual(after);
      const restDelivery = {
        externalKey: randomUUID(),
        deliveredOn: "2026-12-20",
        lines: [{ lineId, quantity: 6 }],
      };
      await fixture.run((tx, scope) =>
        sales.deliver(tx, scope, order.id, restDelivery),
      );
      const complete = await snapshot(order.id);
      expect(complete.stock.onHand).toBe(beforeDelivery.stock.onHand - 10);
      expect(complete.stock.reserved).toBe(beforeDelivery.stock.reserved - 10);
      expect(complete.movements).toBe(beforeDelivery.movements + 2);
      expect(await plannedDemand()).toEqual({ unreserved: 0, sold: 10, returned: 0 });
      const empty = await pick(order.id, "preview", {});
      expect(empty.statusCode, empty.body).toBe(409);
      expect(empty.json()).toMatchObject({
        error: { code: "PICK_LIST_EMPTY" },
      });

      const audit = await fixture.run((tx) =>
        tx.auditEvent.count({
          where: {
            action: "sales.pick-list.confirmed",
            resourceId: first.json().id,
          },
        }),
      );
      expect(audit).toBe(1);
    });

    it("protects the confirmed pick until cancellation and permits a new pick afterwards", async () => {
      const order = await reservedOrder(2);
      const lineId = order.lines[0]!.id;
      const preview = await pick(order.id, "preview", {});
      expect(preview.statusCode, preview.body).toBe(200);
      const { previewToken, groups } = salesPickListPreviewView.parse(preview.json());
      const planningDemand = () => fixture.run(async (tx, scope) => {
        const stock = await tx.financeStockItem.findUniqueOrThrow({ where: { id: fixture.itemId } });
        return sales.readInventoryPlanningSales(tx, scope, {
          articleId: stock.articleId, warehouseId: groups[0]!.warehouseId,
          from: new Date("2026-12-20"), until: new Date("2026-12-21"),
        });
      });
      const startingDemand = (await planningDemand())!.unreserved;
      const confirm = await pick(order.id, "confirm", {
        requestId: randomUUID(),
        previewToken,
      });
      expect(confirm.statusCode, confirm.body).toBe(200);

      const reserveTarget = (quantity: number, expectedReserved: number) =>
        fixture.run((tx, scope) =>
          sales.reserve(tx, scope, order.id, {
            externalKey: randomUUID(),
            mode: "target",
            lines: [{ lineId, quantity, expectedReserved }],
          }),
        );
      const beforeCancellation = await snapshot(order.id);
      await expect(reserveTarget(0, 2)).rejects.toThrow("ORDER_PICK_LINE_LOCKED");
      expect(await snapshot(order.id)).toEqual(beforeCancellation);
      const confirmationId = salesPickListConfirmView.parse(confirm.json()).id;
      expect((await pick(order.id, "cancel", { confirmationId }, "viewer")).statusCode).toBe(403);
      expect((await pick(order.id, "cancel", { confirmationId }, "owner", fixture.otherProjectId)).statusCode).toBe(404);
      const canceled = await pick(order.id, "cancel", { confirmationId });
      expect(canceled.statusCode, canceled.body).toBe(200);
      expect(canceled.json()).toMatchObject({ active: null });
      expect(await snapshot(order.id)).toEqual(beforeCancellation);
      await reserveTarget(0, 2);
      expect((await planningDemand())!.unreserved).toBe(startingDemand + 2);
      const empty = await pick(order.id, "preview", {});
      expect(empty.statusCode, empty.body).toBe(409);
      expect(empty.json()).toMatchObject({
        error: { code: "PICK_LIST_EMPTY" },
      });
      await reserveTarget(2, 0);
      expect((await planningDemand())!.unreserved).toBe(startingDemand);

      const renewed = await pick(order.id, "preview", {});
      expect(renewed.statusCode, renewed.body).toBe(200);
      const renewedConfirmation = await pick(order.id, "confirm", {
        requestId: randomUUID(),
        previewToken: salesPickListPreviewView.parse(renewed.json())
          .previewToken,
      });
      expect(renewedConfirmation.statusCode, renewedConfirmation.body).toBe(
        200,
      );
      expect(
        salesPickListConfirmView.parse(renewedConfirmation.json()).plan.lines,
      ).toEqual([{ lineId, quantity: "2" }]);
      expect((await snapshot(order.id)).lines[0]!.delivered.toString()).toBe(
        "0",
      );
    });

    it("rejects foreign order IDs, viewers, service lines and a preview overtaken by native delivery", async () => {
      const order = await reservedOrder(1);
      expect((await pick(order.id, "preview", {}, "viewer")).statusCode).toBe(
        403,
      );
      expect((await pick(order.id, "preview", {}, "outsider")).statusCode).toBe(
        404,
      );
      expect(
        (await pick(order.id, "preview", {}, "owner", fixture.otherProjectId))
          .statusCode,
      ).toBe(404);
      const service = await pick(order.id, "preview", {
        lines: [{ lineId: order.lines[1]!.id, quantity: 1 }],
      });
      expect(service.statusCode, service.body).toBe(409);
      expect(service.json()).toMatchObject({
        error: { code: "PICK_LINE_NOT_RESERVED" },
      });

      const preview = await pick(order.id, "preview", {});
      expect(preview.statusCode, preview.body).toBe(200);
      const { previewToken } = salesPickListPreviewView.parse(preview.json());
      const input = {
        externalKey: randomUUID(),
        deliveredOn: "2026-12-20",
        lines: [{ lineId: order.lines[0]!.id, quantity: 1 }],
      };
      let markShipped!: () => void;
      let allowCommit!: () => void;
      const shipped = new Promise<void>((resolve) => {
        markShipped = resolve;
      });
      const commit = new Promise<void>((resolve) => {
        allowCommit = resolve;
      });
      const delivery = fixture.run(async (tx, scope) => {
        await sales.deliver(tx, scope, order.id, input);
        markShipped();
        await commit;
      });
      await Promise.race([shipped, delivery]);
      const confirmation = pick(order.id, "confirm", {
        requestId: randomUUID(),
        previewToken,
      });
      allowCommit();
      const [stale] = await Promise.all([confirmation, delivery]);
      expect(stale.statusCode, stale.body).toBe(409);
      expect(stale.json()).toMatchObject({
        error: { code: "PICK_LIST_STALE" },
      });
    });
  },
);
