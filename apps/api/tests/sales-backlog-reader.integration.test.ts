import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { salesBacklogListView } from "../../../packages/schemas/src/sales-backlog.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import {
  readOrderReservations,
  setOrderReservation,
} from "../src/modules/sales/order-reservations.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

type Actor = "owner" | "editor" | "viewer";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.15 Sales backlog reader",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    const cookies = new Map<Actor, string>();

    beforeAll(async () => {
      Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_SALES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }).forEach(([key, value]) => vi.stubEnv(key, value));
      app = await buildServer();
      fixture = await shippingFixture();
      for (const [index, actor] of (
        ["owner", "editor", "viewer"] as const
      ).entries()) {
        const { email, password } = fixture.people[actor]!;
        const result = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${145 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(result.statusCode).toBe(200);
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
      query: string,
      actor: Actor,
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/finance/sales/backlog?${query}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(actor)!,
        },
      });
    }

    async function read(
      query = "",
      actor: Actor = "owner",
      projectId?: string,
    ) {
      const result = await request(query, actor, projectId);
      expect(result.statusCode, result.body).toBe(200);
      expect(result.headers["cache-control"]).toBe("private, no-store");
      expect(result.body).not.toContain("Synthetic private address");
      return salesBacklogListView.parse(result.json());
    }

    function stock(variant: string) {
      return fixture.run(async (tx, s) => {
        const { id } = await createStockItem(tx, s, {
          sku: randomUUID(),
          variant,
          unit: "piece",
          location: "AP08.15 test warehouse",
        });
        return tx.financeStockItem.findFirstOrThrow({
          where: { id, workspaceId: s.workspaceId, projectId: s.projectId },
          select: { id: true, articleId: true, sku: true },
        });
      });
    }

    function receive(itemId: string, delta: number) {
      return fixture.run((tx, s) =>
        moveStock(tx, s, itemId, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta,
          reason: "Synthetic backlog receipt",
        }),
      );
    }

    function seedPosition(
      reference: string,
      description: string,
      {
        itemId,
        articleId,
        quantity = 4,
        unitSnapshot,
        createdAt = new Date("2026-11-26T14:00:00.000Z"),
        promisedOn,
        state = "open",
        directFulfillment = false,
      }: {
        itemId?: string;
        articleId?: string;
        quantity?: number | string;
        unitSnapshot?: {
          unitCode: string;
          baseUnitCode: string;
          numerator: string;
          denominator: string;
          baseQuantity: number;
        };
        createdAt?: Date;
        promisedOn?: string;
        state?: "open" | "closed";
        directFulfillment?: boolean;
      } = {},
    ) {
      return fixture.run(async (tx, s) => {
        const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
        const orderId = randomUUID();
        const lineId = randomUUID();
        const offerId = randomUUID();
        const companyId = fixture.companies.customerA!.id;
        await tx.financeSaleOffer.create({
          data: {
            ...tenant,
            id: offerId,
            externalKey: reference,
            companyId,
            createdAt,
            acceptedAt: createdAt,
            revision: 1,
            snapshot: {
              recipient: {
                name: "Synthetic customer",
                address: "Synthetic private address",
              },
              ...(promisedOn && { promisedDeliveryOn: promisedOn }),
            },
          },
        });
        await tx.financeSaleOrder.create({
          data: {
            ...tenant,
            id: orderId,
            offerId,
            externalKey: reference,
            createdAt,
            status: state,
            directFulfillment,
          },
        });
        await tx.financeSaleLine.create({
          data: {
            ...tenant,
            id: lineId,
            orderId,
            position: 0,
            description,
            quantity,
            itemId,
            articleId,
            unitSnapshot,
            unitNet: "1.25",
            taxBasisPoints: 0,
          },
        });
        return { orderId, lineId };
      });
    }

    it("filters and pages the same backlog grouped by order and by article, updating availability after intake", async () => {
      const item = await stock("backlog-physical");
      const first = await seedPosition("backlog-physical-A_7%", "Bracket", {
        itemId: item.id,
        promisedOn: "2026-12-18",
      });
      const second = await seedPosition("backlog-physical-B", "Bracket", {
        itemId: item.id,
        createdAt: new Date("2026-11-27T14:00:00.000Z"),
      });
      await seedPosition("backlog-physical-other", "Ignored service");
      await seedPosition("backlog-physical-dropship", "Ignored direct order", {
        itemId: item.id,
        directFulfillment: true,
      });
      await seedPosition("backlog-physical-closed", "Ignored closed order", {
        itemId: item.id,
        state: "closed",
      });

      let backlog = await read("q=backlog-physical&cause=stock_shortage");
      expect(backlog.total).toBe(2);
      expect(backlog.items).toMatchObject([
        {
          ...first,
          open: 4,
          reserved: 0,
          need: 4,
          available: 0,
          promisedOn: "2026-12-18",
          cause: "stock_shortage",
          owner: "sales",
          action: "review",
          groupKey: first.orderId,
        },
        { ...second, need: 4, available: 0, promisedOn: null },
      ]);
      await receive(item.id, 5);
      backlog = await read("q=backlog-physical&cause=stock_available");
      expect(backlog.total).toBe(2);
      expect(backlog.items).toMatchObject([
        { ...first, available: 4, owner: "warehouse", action: "allocate" },
        { ...second, available: 4 },
      ]);
      await fixture.run(async (tx, s) => {
        const reservations = await readOrderReservations(tx, s, first.orderId);
        await setOrderReservation(tx, s, first.orderId, {
          lineId: first.lineId,
          externalKey: randomUUID(),
          quantity: 3,
          version: reservations.lines[0]!.version,
        });
      });
      const byOrder = await read("q=backlog-physical&groupBy=order");
      const firstPage = await read(
        "q=backlog-physical&groupBy=article&pageSize=1",
      );
      const secondPage = await read(
        "q=backlog-physical&groupBy=article&pageSize=1&page=2",
      );
      expect(byOrder.items).toMatchObject([
        { ...first, open: 4, reserved: 3, need: 1, available: 1 },
        { ...second, open: 4, reserved: 0, need: 4, available: 2 },
      ]);
      expect(firstPage).toMatchObject({
        total: 2,
        page: 1,
        items: [{ ...byOrder.items[0], groupKey: item.articleId }],
      });
      expect(secondPage).toMatchObject({
        total: 2,
        page: 2,
        items: [{ ...byOrder.items[1], groupKey: item.articleId }],
      });
      const literal = await read(new URLSearchParams({ q: "A_7%" }).toString());
      expect(literal.items).toMatchObject([first]);
      expect(
        (await read("q=backlog-physical", "owner", fixture.otherProjectId))
          .items,
      ).toEqual([]);
    });

    it("retains fractional need and groups a product across warehouses while separating two products with the same label", async () => {
      const firstStock = await stock("Legacy label");
      const otherStock = await stock("Legacy label");
      const first = await seedPosition("backlog-fraction-A", "Legacy label", {
        itemId: firstStock.id,
        quantity: "4.5",
        unitSnapshot: {
          unitCode: "pack",
          baseUnitCode: "piece",
          numerator: "2",
          denominator: "1",
          baseQuantity: 9,
        },
      });
      const second = await seedPosition("backlog-fraction-B", "Legacy label", {
        itemId: otherStock.id,
        createdAt: new Date("2026-11-27T14:00:00.000Z"),
      });
      const satellite = await fixture.run((tx, s) =>
        tx.financeStockItem.create({
          data: {
            id: randomUUID(),
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            sku: firstStock.sku,
            articleId: firstStock.articleId,
            variant: "Second warehouse for the first product",
            unit: "piece",
            location: "AP08.15 satellite warehouse",
          },
        }),
      );
      const third = await seedPosition("backlog-fraction-C", "Legacy label", {
        itemId: satellite.id,
        createdAt: new Date("2026-11-28T14:00:00.000Z"),
      });
      await receive(firstStock.id, 5);
      const result = await read("groupBy=article&q=backlog-fraction");
      expect(result.items).toMatchObject([
        {
          ...first,
          articleId: firstStock.articleId,
          unit: "pack",
          open: "4.5",
          need: "4.5",
          available: "2.5",
          cause: "stock_available",
        },
        { ...third, articleId: firstStock.articleId, need: 4, available: 0 },
        { ...second, articleId: otherStock.articleId, need: 4, available: 0 },
      ]);
      expect(new Set(result.items.map(({ groupKey }) => groupKey)).size).toBe(
        2,
      );
    });

    it("keeps Sales-only backlog data readable without disclosing Inventory stock or actions", async () => {
      const item = await stock("Role restricted");
      await receive(item.id, 4);
      const row = await seedPosition("backlog-role", "Role restricted", {
        itemId: item.id,
      });
      await authDb.projectMemberModuleRole.upsert({
        where: {
          projectId_userId_moduleId: {
            projectId: fixture.projectId,
            userId: fixture.people.editor!.id,
            moduleId: "inventory",
          },
        },
        create: {
          workspaceId: fixture.workspaceId,
          projectId: fixture.projectId,
          userId: fixture.people.editor!.id,
          moduleId: "inventory",
          role: "none",
        },
        update: { role: "none" },
      });
      const backlog = await read("q=backlog-role", "editor");
      expect(backlog.items).toMatchObject([
        {
          ...row,
          articleId: null,
          available: null,
          cause: "availability_unknown",
          owner: "sales",
          action: "review",
          need: 4,
        },
      ]);
      expect(
        (await read("q=backlog-role&cause=stock_available", "editor")).total,
      ).toBe(0);
      expect((await request("q=backlog-role", "viewer")).statusCode).toBe(403);
      expect(
        (await request("q=backlog-role", "editor", fixture.otherProjectId))
          .statusCode,
      ).toBe(404);
    });
  },
);
