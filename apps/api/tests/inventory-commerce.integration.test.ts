import { randomUUID } from "node:crypto";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import { inventoryAvailabilitySnapshot } from "../../../packages/schemas/src/inventory-commerce.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import { inventoryCommerceTools } from "../src/modules/inventory/commerce-tools.ts";
import { moveStock } from "../src/modules/inventory/service.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP04.12 Inventory commerce reads",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let cookie = "";
    let callIndex = 0;

    async function request(
      method: "GET" | "POST" | "PATCH",
      path: string,
      payload?: object,
    ) {
      return app.inject({
        method,
        url: path.startsWith("/api/")
          ? path
          : `/api/projects/${fixture.projectId}/inventory${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie,
          [CLIENT_IP_HEADER]: `198.18.25.${++callIndex}`,
        },
        ...(payload ? { payload } : {}),
      });
    }

    async function post<T>(path: string, payload: object) {
      const response = await request("POST", path, payload);
      expect(response.statusCode, response.body).toBe(200);
      return response.json<T>();
    }

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_FINANCE: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      fixture = await shippingFixture();
      for (const projectId of [fixture.projectId, fixture.otherProjectId]) {
        await fixture.run(
          async (tx, { workspaceId }) => {
            await tx.projectModule.create({
              data: {
                workspaceId,
                projectId,
                moduleId: "inventory",
                enabled: true,
                moduleVersion: "1.0.0",
              },
            });
          },
          "owner",
          projectId,
        );
      }
      app = await buildServer();
      const { email, password } = fixture.people.owner!;
      const response = await request("POST", "/api/auth/sign-in/email", {
        email,
        password,
      });
      expect(response.statusCode, response.body).toBe(200);
      cookie = [response.headers["set-cookie"]]
        .flat()
        .map((entry) => entry?.split(";")[0])
        .join("; ");
    });

    afterAll(async () => {
      await app?.close();
      if (fixture) {
        await authDb.workspace.delete({ where: { id: fixture.workspaceId } });
        await authDb.user.deleteMany({
          where: {
            id: { in: Object.values(fixture.people).map(({ id }) => id) },
          },
        });
      }
      await closeDatabase();
      vi.unstubAllEnvs();
    });

    it("reconciles one paged stock snapshot against native availability and redacts MCP ledger and planning reads", async () => {
      const warehouseId = randomUUID();
      await post("/warehouses", {
        id: warehouseId,
        code: "AP04-SNAPSHOT",
        name: "Synthetic warehouse",
      });
      const { id: articleId } = await post<{ id: string }>("/articles", {
        sku: "AP04-SNAPSHOT",
        name: "Synthetic snapshot article",
        baseUnitCode: "piece",
        activate: true,
      });
      async function position(code: string, saleEnabled = true) {
        const locationId = randomUUID();
        await post(`/warehouses/${warehouseId}/locations`, {
          id: locationId,
          code,
          name: code,
          saleEnabled,
          reservationEnabled: saleEnabled,
        });
        const { positions } = await post<{
          positions: { id: string; locationId: string }[];
        }>(`/articles/${articleId}/positions`, { locationId });
        return positions.find((row) => row.locationId === locationId)!.id;
      }
      const positionId = await position("SELLABLE");
      const unavailableId = await position("UNSELLABLE", false);
      const stock = (id: string, delta: number) =>
        fixture.run((tx, scope) =>
          moveStock(tx, scope, id, {
            externalKey: randomUUID(),
            kind: "receipt",
            delta,
            reason: "Synthetic note excluded from the MCP result",
          }),
        );
      await stock(positionId, 5);
      await stock(unavailableId, 23);
      const url = `/commerce/availability?articleId=${articleId}&warehouseId=${warehouseId}&limit=1`;
      const load = async (filters = "") => {
        const response = await request("GET", url + filters);
        expect(response.statusCode, response.body).toBe(200);
        expect(response.headers["cache-control"]).toBe("private, no-store");
        return inventoryAvailabilitySnapshot.parse(response.json());
      };
      const first = await load();
      expect(first).toMatchObject({
        version: 1,
        projectId: fixture.projectId,
        articleId,
        warehouseId,
        baseUnitCode: "piece",
        availableQuantity: 5,
        reasons: [],
        channel: { status: "unsupported", reason: "CHANNEL_REQUIRED" },
      });
      expect(first.positions).toHaveLength(1);
      expect(first.nextCursor).toBeTruthy();
      const second = await load(
        `&cursor=${first.nextCursor}&channelId=unmapped-external-channel`,
      );
      expect(second.nextCursor).toBeNull();
      expect(second.revision).toBe(first.revision);
      expect(second.channel).toEqual({
        status: "unsupported",
        reason: "CHANNEL_POLICY_UNAVAILABLE",
      });
      expect([...first.positions, ...second.positions]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ positionId, availableQuantity: 5 }),
          expect.objectContaining({
            positionId: unavailableId,
            availableQuantity: 0,
          }),
        ]),
      );
      expect(
        (await request("GET", url + `&cursor=${fixture.itemId}`)).statusCode,
      ).toBe(404);

      await stock(positionId, 2);
      const revised = await load();
      expect(revised.availableQuantity).toBe(7);
      expect(revised.revision).not.toBe(first.revision);

      const context = {
        scope: fixture.scope("editor"),
        runId: randomUUID(),
        conversationId: randomUUID(),
        callIndex: 1,
      };
      const [availability, ledger, planning] = inventoryCommerceTools;
      const ledgerPage = await ledger.execute(context, {
        positionId,
        limit: 1,
      });
      const ledgerView = ledger.outputSchema!.parse(ledgerPage.output);
      expect(ledgerView).toMatchObject({
        items: [{ itemId: positionId, delta: 2 }],
      });
      expect(JSON.stringify(ledgerView)).not.toMatch(
        /Synthetic note|externalKey|reference|reason/,
      );
      const original = await ledger.execute(context, {
        positionId,
        cursor: z.object({ nextCursor: z.uuid() }).parse(ledgerView).nextCursor,
      });
      expect(original.output).toMatchObject({
        items: [{ itemId: positionId, delta: 5 }],
        nextCursor: null,
      });
      const plan = await planning.execute(context, { articleId, warehouseId });
      expect(planning.outputSchema!.parse(plan.output)).toMatchObject({
        unitCode: "piece",
        free: 7,
      });
      expect(JSON.stringify(plan.output)).not.toMatch(
        /purchaseCost|previewToken|purchasingDraftId/,
      );

      await post(`/stock-items/${positionId}/holds`, {
        externalKey: randomUUID(),
        kind: "block",
        quantity: 7,
        reference: "Synthetic fully blocked position",
      });
      const blocked = await load();
      expect(blocked).toMatchObject({
        availableQuantity: 0,
        reasons: ["NO_ELIGIBLE_QUANTITY"],
      });
      expect(blocked.revision).not.toBe(revised.revision);
      const target = { articleId, warehouseId };
      await expect(
        availability.execute(
          { ...context, scope: fixture.scope("viewer") },
          target,
        ),
      ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
      await expect(
        availability.execute(
          { ...context, scope: fixture.scope("owner", fixture.otherProjectId) },
          target,
        ),
      ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
      await fixture.run(async (tx) => {
        await tx.projectModule.updateMany({
          where: { moduleId: "inventory" },
          data: { enabled: false },
        });
      });
      await expect(availability.execute(context, target)).rejects.toMatchObject(
        { code: "MODULE_DISABLED", status: 404 },
      );
    });
  },
);
