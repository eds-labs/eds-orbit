import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import { createShipment } from "../src/modules/logistics/service.ts";
import * as sales from "../src/modules/sales/service.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP04.10 external return label",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let f: Awaited<ReturnType<typeof shippingFixture>>;
    let originId: string;
    let lineId: string;
    let requestNo = 0;
    const cookies = new Map<string, string>();

    const call = (
      method: "GET" | "POST" | "PUT",
      path: string,
      payload?: object | Buffer,
      who = "owner",
    ) =>
      app.inject({
        method,
        url: path.startsWith("/api/")
          ? path
          : `/api/projects/${f.projectId}/finance${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(who) || "",
          [CLIENT_IP_HEADER]: `198.18.35.${++requestNo}`,
          ...(Buffer.isBuffer(payload)
            ? { "content-type": "application/octet-stream" }
            : {}),
        },
        ...(payload ? { payload } : {}),
      });

    async function result<T>(response: ReturnType<typeof call>): Promise<T> {
      const row = await response;
      expect(row.statusCode, row.body).toBe(200);
      return row.json();
    }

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
      for (const who of ["owner", "editor", "viewer"]) {
        const { email, password } = f.people[who]!;
        const response = await call("POST", "/api/auth/sign-in/email", {
          email,
          password,
        });
        expect(response.statusCode).toBe(200);
        const header = response.headers["set-cookie"];
        cookies.set(
          who,
          (Array.isArray(header) ? header : [header])
            .map((value) => value!.split(";")[0])
            .join("; "),
        );
      }
      const order = await f.replayShopMessage();
      lineId = order.lines[0]!.id;
      originId = await f.run(async (tx, scope) => {
        const delivery = await sales.deliver(tx, scope, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-29",
          lines: [{ lineId, quantity: 2 }],
        });
        const row = await createShipment(tx, scope, {
          externalKey: randomUUID(),
          deliveryId: delivery.id,
          carrier: "external-outbound",
          service: "external-service",
          parcel: f.parcel,
          lines: [{ lineId, quantity: 2 }],
        });
        await tx.financeShipment.update({
          where: { id: row.id },
          data: { bookingState: "managed_dispatched", status: "in_transit" },
        });
        return row.id;
      });
    }, 30_000);

    afterAll(async () => {
      await app?.close();
      if (f) await authDb.workspace.delete({ where: { id: f.workspaceId } });
      await closeDatabase();
    });

    it("binds exact partial quantities, stages a scoped return PDF and records handoff without stock or receipt writes", async () => {
      const claim = {
        externalKey: randomUUID(),
        originShipmentId: originId,
        labelMode: "manual",
        reason: "Synthetic return",
        customerMessage: "Synthetic partial claim",
        returnTransport: {
          carrier: "external-return",
          service: "external-road",
          weightGrams: 250,
          lengthMm: 150,
          widthMm: 100,
          heightMm: 55,
          mode: "road",
          packaging: "closed box",
          condition: "normal",
        },
        lines: [
          { lineId, quantity: 1, reason: "One unit", handling: "inspect" },
        ],
      };
      const ledgerBaseline = await f.run((tx) =>
        tx.financeStockMovement.count({ where: { projectId: f.projectId } }),
      );
      const wrongMode = await call("POST", "/returns", {
        ...claim,
        labelMode: "fixture",
      });
      expect(wrongMode.statusCode).toBe(409);
      expect(wrongMode.json()).toMatchObject({
        error: { code: "RETURN_EXTERNAL_ORIGIN_REQUIRES_MANUAL_LABEL" },
      });
      const request = await result<{ id: string; shipmentId: string }>(
        call("POST", "/returns", claim),
      );
      expect(await result(call("POST", "/returns", claim))).toEqual(request);
      const excess = await call("POST", "/returns", {
        ...claim,
        externalKey: randomUUID(),
        lines: [{ ...claim.lines[0], quantity: 2 }],
      });
      expect(excess.statusCode).toBe(409);
      expect(excess.json()).toMatchObject({
        error: { code: "RETURN_QUANTITY_EXCEEDED" },
      });

      const pdf = Buffer.from(
        "%PDF-1.4\n% synthetic externally prepared return label\n%%EOF\n",
      );
      const path = `/returns/${request.id}`;
      const booking = await call(
        "POST",
        `/shipping/${request.shipmentId}/book`,
      );
      expect(booking.json()).toMatchObject({
        error: { code: "SHIPMENT_EXTERNAL_HANDOFF_ONLY" },
      });
      const unavailable = await call("POST", path + "/external-dispatch", {
        externalKey: "empty",
        confirmed: true,
      });
      expect(unavailable.statusCode).toBe(422);
      expect(
        (await call("PUT", path + "/label-file", pdf, "viewer")).statusCode,
      ).toBe(403);
      const uploaded = await result<{ id: string }>(
        call("PUT", path + "/label-file", pdf),
      );
      expect(await result(call("PUT", path + "/label-file", pdf))).toEqual(
        uploaded,
      );
      const downloaded = await call(
        "GET",
        `/shipping/${request.shipmentId}/label`,
      );
      expect(downloaded.headers["content-disposition"]).toContain("attachment");
      expect(downloaded.rawPayload).toEqual(pdf);

      const command = {
        externalKey: randomUUID(),
        confirmed: true,
        trackingNumber: "RETURN-123",
        actualCost: { minorAmount: 1250, currency: "JPY" },
      };
      expect(
        (await call("POST", path + "/external-dispatch", command, "editor"))
          .statusCode,
      ).toBe(403);
      const [dispatched, replay] = await Promise.all([
        result(call("POST", path + "/external-dispatch", command)),
        result(call("POST", path + "/external-dispatch", command)),
      ]);
      expect(dispatched).toEqual(replay);
      expect(dispatched).toMatchObject({
        status: "in_transit",
        bookingState: "managed_dispatched",
        trackingNumber: "RETURN-123",
        labelFileId: uploaded.id,
      });
      expect(
        (
          await call("POST", path + "/external-dispatch", {
            ...command,
            trackingNumber: "CHANGED",
          })
        ).statusCode,
      ).toBe(409);
      expect((await call("PUT", path + "/label-file", pdf)).statusCode).toBe(
        409,
      );
      await f.run(async (tx) => {
        expect(
          await tx.financeShipment.findUniqueOrThrow({
            where: { id: request.shipmentId },
          }),
        ).toMatchObject({
          originShipmentId: originId,
          bookingId: null,
          costMinor: 1250,
          currency: "JPY",
          lines: [{ lineId, quantity: 1 }],
          parcel: {
            weightGrams: 250,
            sender: f.parcel.recipient,
            recipient: f.parcel.sender,
          },
        });
        expect(
          await tx.financeReturnCase.findUniqueOrThrow({
            where: { id: request.id },
          }),
        ).toMatchObject({ state: "requested" });
        expect(
          await tx.financeTrackingEvent.count({
            where: { shipmentId: request.shipmentId },
          }),
        ).toBe(1);
        expect(
          await tx.financeStockMovement.count({
            where: { projectId: f.projectId },
          }),
        ).toBe(ledgerBaseline);
        expect(
          await tx.logisticsReturnReceipt.count({
            where: { returnCaseId: request.id },
          }),
        ).toBe(0);
      });
      const stock = () =>
        f.run((tx) =>
          tx.financeStockItem.findUniqueOrThrow({
            where: { id: f.itemId },
            select: { onHand: true, inspectionOnHand: true },
          }),
        );
      const beforeReceipt = await stock();
      const receipt = await result<{ id: string }>(
        call("POST", path + "/receipts", {
          requestId: randomUUID(),
          confirmed: true,
          lines: [{ lineId, quantity: 1 }],
        }),
      );
      expect(await stock()).toEqual({
        onHand: beforeReceipt.onHand,
        inspectionOnHand: beforeReceipt.inspectionOnHand + 1,
      });
      await result(
        call("POST", path + "/dispositions", {
          requestId: randomUUID(),
          confirmed: true,
          lines: [
            {
              receiptId: receipt.id,
              lineId,
              quantity: 1,
              result: "good",
              decision: "restock",
              reason: "Synthetic inspection",
            },
          ],
        }),
      );
      expect(await stock()).toEqual({
        onHand: beforeReceipt.onHand + 1,
        inspectionOnHand: beforeReceipt.inspectionOnHand,
      });
    }, 30_000);
  },
);
