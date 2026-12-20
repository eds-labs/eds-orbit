import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import {
  listCommerceShipments,
  logisticsCommerceTools,
  readShipmentCommerceEligibility,
} from "../src/modules/logistics/commerce-read.ts";
import { setShippingCarrierForTests } from "../src/modules/logistics/carrier.ts";
import {
  bookShipment,
  createShipment,
  previewShipmentOperation,
} from "../src/modules/logistics/service.ts";
import * as sales from "../src/modules/sales/service.ts";
import { buildServer } from "../src/server.ts";
import {
  FixtureCarrier,
  shippingFixture,
} from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP04.12 scoped Logistics reads",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let f: Awaited<ReturnType<typeof shippingFixture>>;
    let carrier: FixtureCarrier;
    let folder: string;
    let firstShipmentId: string;
    let secondShipmentId: string;
    let requestNo = 0;
    const cookies = new Map<string, string>();

    function call(
      who: string,
      method: "GET" | "POST",
      url: string,
      payload?: object,
    ) {
      return app.inject({
        method,
        url,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(who) ?? "",
          [CLIENT_IP_HEADER]: `198.18.39.${++requestNo}`,
        },
        ...(payload && { payload }),
      });
    }

    const eligibilityPath = (projectId = f.projectId) =>
      `/api/projects/${projectId}/finance/shipping/${firstShipmentId}/commerce-eligibility`;

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_FINANCE: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FILES: "true",
        FILES_BACKEND: "database",
        FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      f = await shippingFixture();
      app = await buildServer();
      folder = mkdtempSync(join(tmpdir(), "orbit-ap04-12-logistics-"));
      carrier = new FixtureCarrier(join(folder, "carrier.json"));
      setShippingCarrierForTests(carrier);

      for (const who of ["owner", "editor", "viewer", "outsider"]) {
        const { email, password } = f.people[who]!;
        const response = await call("", "POST", "/api/auth/sign-in/email", {
          email,
          password,
        });
        expect(response.statusCode).toBe(200);
        const header = response.headers["set-cookie"];
        cookies.set(
          who,
          (Array.isArray(header) ? header : [header])
            .map((part) => part!.split(";")[0])
            .join("; "),
        );
      }

      const order = await f.replayShopMessage();
      const lines = [{ lineId: order.lines[0]!.id, quantity: 1 }];
      const ids = await f.run(async (tx, scope) => {
        const delivery = await sales.deliver(tx, scope, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-29",
          lines: [{ lineId: order.lines[0]!.id, quantity: 2 }],
        });
        const shipments = [];
        for (let index = 0; index < 2; index++) {
          const parcel = await createShipment(tx, scope, {
            externalKey: randomUUID(),
            deliveryId: delivery.id,
            carrier: carrier.id,
            service: "sensitive-carrier-service",
            parcel: f.parcel,
            lines,
          });
          shipments.push(parcel.id);
        }
        return shipments;
      });
      [firstShipmentId, secondShipmentId] = [ids[0]!, ids[1]!];
    }, 30_000);

    afterAll(async () => {
      setShippingCarrierForTests(null);
      await app?.close();
      if (f) await authDb.workspace.delete({ where: { id: f.workspaceId } });
      await closeDatabase();
      if (folder) rmSync(folder, { recursive: true, force: true });
    });

    it("uses the native decision, reports unsupported channels, and changes revision on native lifecycle change", async () => {
      const native = await f.run((tx, scope) =>
        previewShipmentOperation(tx, scope, firstShipmentId),
      );
      const owner = await call("owner", "GET", eligibilityPath());
      expect(owner.statusCode, owner.body).toBe(200);
      expect(owner.headers["cache-control"]).toBe("private, no-store");
      const initial = owner.json();
      expect(initial).toEqual({
        version: 1,
        shipmentId: firstShipmentId,
        asOf: expect.any(String),
        revision: expect.stringMatching(/^[0-9a-f]{64}$/),
        local: {
          decision: native.decision,
          reasonCodes: [
            ...new Set(native.issues.map(({ code }) => code)),
          ].sort(),
        },
        channel: {
          status: "unsupported",
          reasonCode: "CHANNEL_REQUIRED",
          mapping: "unsupported",
        },
      });

      const editor = await call(
        "editor",
        "GET",
        eligibilityPath() + "?channelId=unmapped-external-reference",
      );
      expect(editor.statusCode, editor.body).toBe(200);
      expect(editor.json()).toEqual({
        ...initial,
        asOf: expect.any(String),
        channel: {
          status: "unsupported",
          reasonCode: "CHANNEL_INTEGRATION_UNSUPPORTED",
          mapping: "unsupported",
        },
      });
      const upperCaseAlias = await readShipmentCommerceEligibility(
        f.scope("editor"),
        firstShipmentId.toUpperCase(),
      );
      expect(upperCaseAlias.shipmentId).toBe(firstShipmentId);
      expect(upperCaseAlias.revision).toBe(initial.revision);
      expect(carrier.data().attempts).toBe(0);
      expect(
        await f.run((tx) =>
          tx.inventoryProductOperationCheck.count({
            where: { referenceId: firstShipmentId },
          }),
        ),
      ).toBe(0);

      const booked = await bookShipment(f.scope(), firstShipmentId);
      expect(booked).toMatchObject({
        bookingState: "booked",
        costMinor: 499,
        trackingNumber: "TEST-1",
      });
      const updated = await readShipmentCommerceEligibility(
        f.scope("editor"),
        firstShipmentId,
      );
      expect(updated.revision).not.toBe(initial.revision);
      expect(Object.keys(updated).sort()).toEqual(Object.keys(initial).sort());
      expect(carrier.data().attempts).toBe(1);
    });

    it("paginates bounded safe shipment fields and enforces project, role, and activation constraints", async () => {
      const tool = logisticsCommerceTools.find(
        ({ name }) => name === "logistics_shipments_list",
      )!;
      expect(tool).toMatchObject({
        risk: "R0_read",
        mcpScopes: ["orbit:logistics.read"],
      });
      const scope = f.scope("editor");
      const context = {
        scope,
        runId: randomUUID(),
        conversationId: randomUUID(),
        callIndex: 1,
      };
      const first = await listCommerceShipments(scope, {
        cursor: null,
        limit: 1,
      });
      expect(first.items).toHaveLength(1);
      expect(first.nextCursor).toBe(first.items[0]?.shipmentId);
      const second = await listCommerceShipments(scope, {
        cursor: first.nextCursor,
        limit: 1,
      });
      const both = [...first.items, ...second.items];
      expect(both.map(({ shipmentId }) => shipmentId).sort()).toEqual(
        [firstShipmentId, secondShipmentId].sort(),
      );
      expect(second.nextCursor).toBeNull();
      for (const item of both) {
        expect(item).toEqual({
          shipmentId: expect.any(String),
          direction: "outbound",
          status: expect.any(String),
          bookingState: expect.any(String),
          createdAt: expect.any(String),
          lastEventAt: item.lastEventAt,
        });
      }
      const result = await tool.execute(context, { cursor: null, limit: 1 });
      expect(result.output).toEqual({ ...first, asOf: expect.any(String) });
      await expect(
        tool.execute(context, { cursor: null, limit: 51 }),
      ).rejects.toThrow();
      await expect(
        tool.execute(context, {
          cursor: null,
          limit: 1,
          workspaceId: f.workspaceId,
        }),
      ).rejects.toThrow();

      expect((await call("viewer", "GET", eligibilityPath())).statusCode).toBe(
        403,
      );
      expect(
        (await call("outsider", "GET", eligibilityPath())).statusCode,
      ).toBe(404);
      expect(
        (await call("owner", "GET", eligibilityPath(f.otherProjectId)))
          .statusCode,
      ).toBe(404);
      await expect(
        tool.execute(
          { ...context, scope: f.scope("viewer") },
          { cursor: null, limit: 1 },
        ),
      ).rejects.toMatchObject({ status: 403 });

      await expect(
        tool.execute(
          {
            ...context,
            scope: { ...scope, moduleRoles: { logistics: "viewer" } },
          },
          { cursor: null, limit: 1 },
        ),
      ).rejects.toMatchObject({ status: 403 });
      await f.run((tx) =>
        tx.projectModule.upsert({
          where: {
            workspaceId_projectId_moduleId: {
              workspaceId: f.workspaceId,
              projectId: f.projectId,
              moduleId: "logistics",
            },
          },
          create: {
            workspaceId: f.workspaceId,
            projectId: f.projectId,
            moduleId: "logistics",
            moduleVersion: "1.0.0",
            enabled: false,
          },
          update: { enabled: false },
        }),
      );
      expect((await call("owner", "GET", eligibilityPath())).statusCode).toBe(
        404,
      );
      await expect(
        tool.execute(context, { cursor: null, limit: 1 }),
      ).rejects.toMatchObject({ status: 404 });
    });
  },
);
