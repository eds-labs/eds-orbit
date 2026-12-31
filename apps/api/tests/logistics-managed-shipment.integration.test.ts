import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import {
  actualShippingCostExponent,
  projectActualShippingCost,
} from "../../../packages/schemas/src/logistics-actual-cost.ts";
import type { ManagedShipmentView } from "../../../packages/schemas/src/logistics-managed-shipment.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import * as sales from "../src/modules/sales/service.ts";
import { setShippingCarrierForTests } from "../src/modules/logistics/carrier.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

it("preserves exact shipping minor units for zero-, two- and three-decimal currencies", () => {
  expect(actualShippingCostExponent("JPY")).toBe(0);
  expect(actualShippingCostExponent("EUR")).toBe(2);
  expect(projectActualShippingCost(1532, "KWD")).toEqual({
    minorAmount: 1532,
    currency: "KWD",
    minorUnitExponent: 3,
  });
  expect(projectActualShippingCost(0, "JPY")).toEqual({
    minorAmount: 0,
    currency: "JPY",
    minorUnitExponent: 0,
  });
  expect(projectActualShippingCost(100, "ZZZ")).toBeNull();
  expect(projectActualShippingCost(null, "EUR")).toBeNull();
});

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Configured shipments and AP04.10 handoff evidence",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let f: Awaited<ReturnType<typeof shippingFixture>>;
    const cookies = new Map<string, string>();
    let requestNo = 0;
    const call = (
      who: string,
      method: "GET" | "POST" | "PATCH" | "PUT",
      path: string,
      payload?: object | Buffer,
    ) =>
      app.inject({
        method,
        url: path.startsWith("/api/")
          ? path
          : `/api/projects/${f.projectId}/finance/shipping${path}`,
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
        ORBIT_LOGISTICS_TRACKING_HOSTS: "track.example.invalid",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      f = await shippingFixture();
      app = await buildServer();
      for (const who of ["owner", "editor", "viewer"]) {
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
            .map((value) => value!.split(";")[0])
            .join("; "),
        );
      }
    }, 30_000);

    afterAll(async () => {
      await app?.close();
      if (f) await authDb.workspace.delete({ where: { id: f.workspaceId } });
      await closeDatabase();
    });

    it("binds two manual accounts, retains sender and rate snapshots, and requires tracking and authorized PDF evidence", async () => {
      const order = await f.replayShopMessage();
      const lineId = order.lines[0]!.id;
      const delivery = await f.run((tx, scope) =>
        sales.deliver(tx, scope, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-29",
          lines: [{ lineId, quantity: 1 }],
        }),
      );

      await f.run(async (tx, scope) => {
        const { articleId } = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: f.itemId },
        });
        await tx.inventoryArticleLogistics.create({
          data: {
            id: randomUUID(),
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            articleId,
            updatedBy: scope.userId,
            lengthMm: 110,
            widthMm: 65,
            heightMm: 20,
            netWeightGrams: 380,
            shippingWeightGrams: 420,
          },
        });
      });
      const packagingFields = {
        name: "Synthetic approved default",
        type: "carton",
        innerLengthMm: 130,
        innerWidthMm: 70,
        innerHeightMm: 29,
        outerLengthMm: 140,
        outerWidthMm: 75,
        outerHeightMm: 32,
        tareGrams: 50,
        maxPayloadGrams: 450,
        costAmount: null,
        costCurrency: null,
        trackMaterial: false,
        materialArticleId: null,
        compatibleServices: ["parcel"],
      };
      const preferred = await result<{ id: string }>(
        call("owner", "POST", "/packaging", {
          ...packagingFields,
          code: "METHOD-DEFAULT",
        }),
      );
      const override = await result<{ id: string; version: number }>(
        call("owner", "POST", "/packaging", {
          ...packagingFields,
          code: "SMALLER-OPTION",
          outerLengthMm: 135,
        }),
      );
      const master = "/master";
      const carrier = await result<{ id: string }>(
        call("owner", "POST", master + "/carriers", {
          code: "SYNTHETIC-CARRIER",
          name: "Synthetic carrier",
          logoFileId: null,
          trackingUrlTemplate:
            "https://track.example.invalid/status?id={trackingNumber}",
        }),
      );
      const capabilities = { tracking: true, pdfLabel: true, insurance: true };
      const manual = {
        name: "Synthetic company account",
        carrierId: carrier.id,
        contractReference: "contract-A",
        customerNumber: "ACCOUNT-A",
        connectionId: null,
        environment: "manual",
        productCodes: ["parcel"],
        capabilities,
      };
      const account = await result<{ id: string; version: number }>(
        call("owner", "POST", master + "/accounts", {
          ...manual,
          code: "MANUAL-A",
        }),
      );
      const secondary = await result<{ id: string }>(
        call("owner", "POST", master + "/accounts", {
          ...manual,
          code: "MANUAL-B",
          name: "Synthetic backup carrier account",
          customerNumber: "ACCOUNT-B",
          contractReference: "contract-B",
        }),
      );
      const senderData = {
        name: "Synthetic dispatch site",
        address: f.parcel.sender,
      };
      const sender = await result<{ id: string; version: number }>(
        call("owner", "POST", master + "/senders", {
          ...senderData,
          code: "WAREHOUSE",
        }),
      );
      const fields = {
        name: "Synthetic standard parcel",
        type: "standard",
        accountId: account.id,
        senderProfileId: sender.id,
        productCode: "parcel",
        baseAmount: "19.95",
        baseCurrency: "EUR",
        taxClassId: null,
        transitDays: 2,
        insuranceText: null,
        trackingRequired: true,
        mailEnabled: true,
        labelFormat: "pdf",
        defaultPackagingId: preferred.id,
      };
      const method = await result<{ id: string; version: number }>(
        call("owner", "POST", master + "/methods", {
          ...fields,
          code: "MANUAL-PARCEL",
        }),
      );
      const backup = await result<{ id: string }>(
        call("owner", "POST", master + "/methods", {
          ...fields,
          code: "BACKUP-PARCEL",
          accountId: secondary.id,
        }),
      );
      const options = await result<{ items: ManagedShipmentView["method"][] }>(
        call("editor", "GET", "/methods/options"),
      );
      expect(options.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            methodId: method.id,
            accountId: account.id,
            baseAmount: null,
          }),
          expect.objectContaining({
            methodId: backup.id,
            accountId: secondary.id,
          }),
        ]),
      );
      expect(JSON.stringify(options)).not.toMatch(
        /ACCOUNT-[AB]|contract-[AB]|connectionId/u,
      );

      const { sender: _sender, ...parcel } = f.parcel;
      const input = {
        externalKey: randomUUID(),
        deliveryId: delivery.id,
        methodId: method.id,
        methodVersion: method.version,
        parcel,
        lines: [{ lineId, quantity: 1 }],
      };
      expect((await call("owner", "POST", "/managed", {
        ...input, parcel: { ...parcel, weightGrams: null },
      })).json()).toMatchObject({ error: { code: "SHIPPING_WEIGHT_REQUIRED" } });
      expect((await call("owner", "POST", master + "/methods", {
        ...fields, code: "UNWEIGHED-DEFAULT", weightRequired: false,
      })).json()).toMatchObject({ error: { code: "SHIPPING_WEIGHT_OPTIONAL_UNSUPPORTED" } });
      const unweighedMethod = await result<{ id: string; version: number }>(
        call("owner", "POST", master + "/methods", {
          ...fields, code: "UNWEIGHED-PDF", defaultPackagingId: null,
          weightRequired: false, trackingRequired: false, mailEnabled: false,
        }),
      );
      const { unweighedDelivery, unweighedLineId } = await f.run(async (tx, scope) => {
        const offer = await sales.createOffer(tx, scope, { ...f.offerInput, externalKey: randomUUID() });
        await sales.acceptOffer(tx, scope, offer.id);
        const order = await sales.createOrder(tx, scope, offer.id);
        const unweighedLineId = order.lines[0]!.id;
        const lines = [{ lineId: unweighedLineId, quantity: 1 }];
        await sales.reserve(tx, scope, order.id, { externalKey: randomUUID(), lines });
        const unweighedDelivery = await sales.deliver(tx, scope, order.id, {
          externalKey: randomUUID(), deliveredOn: "2026-11-29", lines,
        });
        return { unweighedDelivery, unweighedLineId };
      });
      const unweighed = await result<ManagedShipmentView>(
        call("owner", "POST", "/managed", {
          ...input, externalKey: randomUUID(), deliveryId: unweighedDelivery.id,
          methodId: unweighedMethod.id, methodVersion: unweighedMethod.version,
          parcel: { ...parcel, weightGrams: null },
          lines: [{ lineId: unweighedLineId, quantity: 1 }],
        }),
      );
      expect(unweighed.method.weightRequired).toBe(false);
      const stored = await f.run((tx) =>
        tx.financeShipment.findUniqueOrThrow({ where: { id: unweighed.shipmentId } }),
      );
      expect(stored.parcel).toMatchObject({ weightGrams: null });
      expect(await result(call("owner", "POST", `/${unweighed.shipmentId}/dispatch`, {
        externalKey: randomUUID(), confirmed: true,
      }))).toMatchObject({ bookingState: "managed_dispatched" });

      const view = await result<ManagedShipmentView>(
        call("owner", "POST", "/managed", input),
      );
      const path = `/${view.shipmentId}`;
      expect(view).toMatchObject({
        status: "pending",
        bookingState: "managed_pending",
        method: {
          accountId: account.id,
          accountVersion: 1,
          sender: f.parcel.sender,
          baseAmount: "19.95",
        },
      });

      await result(
        call("owner", "PATCH", master + "/accounts/" + account.id, {
          ...manual,
          version: account.version,
          active: true,
          customerNumber: "ACCOUNT-CHANGED",
        }),
      );
      await result(
        call("owner", "PATCH", master + "/senders/" + sender.id, {
          ...senderData,
          version: sender.version,
          active: true,
          address: { ...senderData.address, postalCode: "98765" },
        }),
      );
      expect(await result(call("owner", "POST", "/managed", input))).toEqual(
        view,
      );
      expect((await call("owner", "POST", path + "/book")).statusCode).toBe(
        409,
      );

      const dispatch = { externalKey: randomUUID(), confirmed: true };
      expect(
        (await call("owner", "POST", path + "/dispatch", dispatch)).json(),
      ).toMatchObject({
        error: { code: "SHIPPING_TRACKING_REQUIRED" },
      });
      const label = Buffer.from(
        "%PDF-1.4\n% synthetic local label fixture\n%%EOF\n",
      );
      expect(
        (await call("viewer", "PUT", path + "/label-file", label)).statusCode,
      ).toBe(403);
      const uploaded = await result<{ id: string }>(
        call("owner", "PUT", path + "/label-file", label),
      );
      const download = await call("owner", "GET", path + "/label");
      expect(download.headers["content-disposition"]).toContain("attachment");
      expect(download.rawPayload).toEqual(label);
      const withTracking = {
        ...dispatch,
        trackingNumber: "TEST 123",
        labelFileId: uploaded.id,
        actualCost: { minorAmount: 1532, currency: "KWD" },
      };
      expect(
        await result(call("owner", "GET", path + "/packaging")),
      ).toMatchObject({
        recommendation: { status: "recommended", packagingId: preferred.id },
      });
      await result(
        call("owner", "POST", path + "/packaging", {
          requestKey: randomUUID(),
          packagingId: override.id,
          version: override.version,
          manualReviewConfirmed: false,
        }),
      );
      expect(
        (await call("owner", "POST", path + "/dispatch", withTracking)).json(),
      ).toMatchObject({
        error: { code: "SHIPPING_PACKAGING_CONFIRMATION_REQUIRED" },
      });
      await result(
        call("owner", "POST", path + "/packaging/confirm", {
          requestKey: randomUUID(),
          confirmed: true,
        }),
      );
      expect(
        (
          await call("owner", "POST", path + "/dispatch", {
            ...withTracking,
            actualCost: { minorAmount: 1532, currency: "ZZZ" },
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (await call("editor", "POST", path + "/dispatch", withTracking))
          .statusCode,
      ).toBe(403);
      const [dispatched, replay] = await Promise.all([
        result<ManagedShipmentView>(
          call("owner", "POST", path + "/dispatch", withTracking),
        ),
        result<ManagedShipmentView>(
          call("owner", "POST", path + "/dispatch", withTracking),
        ),
      ]);
      expect(dispatched).toEqual(replay);
      expect(
        await result(call("editor", "GET", path + "/method")),
      ).toMatchObject({
        shipmentId: view.shipmentId,
        status: "in_transit",
        actualCost: null,
      });
      const overview = await result<{ shipments: Array<{ id: string }> }>(
        call("editor", "GET", `/api/projects/${f.projectId}/finance/shipping`),
      );
      expect(
        overview.shipments.find(({ id }) => id === view.shipmentId),
      ).toMatchObject({
        costMinor: null,
        currency: null,
        actualCost: null,
      });

      expect(dispatched).toMatchObject({
        status: "in_transit",
        bookingState: "managed_dispatched",
        labelFileId: uploaded.id,
        trackingNumber: "TEST 123",
        trackingUrl: "https://track.example.invalid/status?id=TEST%20123",
        actualCost: {
          minorAmount: 1532,
          currency: "KWD",
          minorUnitExponent: 3,
        },
        method: {
          sender: f.parcel.sender,
          accountVersion: 1,
          productCode: "parcel",
        },
      });
      expect(
        (
          await call("owner", "POST", path + "/dispatch", {
            ...withTracking,
            actualCost: { minorAmount: 999, currency: "JPY" },
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (await call("owner", "PUT", path + "/label-file", label)).statusCode,
      ).toBe(409);
      await f.run(async (tx) => {
        const row = await tx.financeShipment.findUniqueOrThrow({
          where: { id: view.shipmentId },
        });
        expect(row).toMatchObject({
          bookingId: null,
          parcel: f.parcel,
          costMinor: 1532,
          currency: "KWD",
        });
        expect(
          await tx.financeTrackingEvent.count({
            where: { shipmentId: row.id },
          }),
        ).toBe(1);
      });
      const tracking = path + "/tracking/events";
      const handoffTime = Date.parse(dispatched.dispatchedAt!);
      const event = {
        externalKey: "observed-delivery",
        state: "delivered",
        occurredAt: new Date(handoffTime + 2000).toISOString(),
        trackingNumber: withTracking.trackingNumber,
      };
      expect(
        (
          await call("owner", "POST", tracking, {
            ...event,
            trackingNumber: "WRONG",
          })
        ).statusCode,
      ).toBe(409);
      expect((await call("viewer", "POST", tracking, event)).statusCode).toBe(
        403,
      );
      expect(
        (
          await call("owner", "POST", tracking, {
            ...event,
            occurredAt: new Date(handoffTime - 1000).toISOString(),
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await call(
            "owner",
            "POST",
            `/api/projects/${f.otherProjectId}/finance/shipping${tracking}`,
            event,
          )
        ).statusCode,
      ).toBe(404);
      const [observed, duplicate] = await Promise.all([
        result(call("owner", "POST", tracking, event)),
        result(call("owner", "POST", tracking, event)),
      ]);
      expect(observed).toEqual(duplicate);
      expect(observed).toMatchObject({ state: "delivered", notified: true });
      expect(
        (
          await call("owner", "POST", tracking, {
            ...event,
            state: "out_for_delivery",
          })
        ).statusCode,
      ).toBe(409);
      expect(
        await result(
          call("owner", "POST", tracking, {
            ...event,
            externalKey: "late-out-for-delivery",
            state: "out_for_delivery",
            occurredAt: new Date(handoffTime + 1000).toISOString(),
          }),
        ),
      ).toMatchObject({ notified: false });
      expect(
        await result(call("owner", "GET", path + "/method")),
      ).toMatchObject({
        status: "delivered",
        actualCost: {
          minorAmount: 1532,
          currency: "KWD",
          minorUnitExponent: 3,
        },
      });
      expect(await result(call("owner", "GET", ""))).toMatchObject({
        shipments: expect.arrayContaining([
          expect.objectContaining({
            id: view.shipmentId,
            actualCost: {
              minorAmount: 1532,
              currency: "KWD",
              minorUnitExponent: 3,
            },
          }),
        ]),
      });
    }, 30_000);

    it("records pickup from the native Sales pickup destination without carrier, tracking, PDF or booking ID", async () => {
      const order = await f.replayShopMessage();
      const lineId = order.lines[0]!.id;
      const delivery = await f.run((tx, scope) =>
        sales.deliver(tx, scope, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-29",
          lines: [{ lineId, quantity: 1 }],
          destination: { kind: "pickup", country: "DE" },
        }),
      );
      const sender = await result<{ id: string }>(
        call("owner", "POST", "/master/senders", {
          code: "PICKUP-SITE",
          name: "Synthetic pickup site",
          address: f.parcel.sender,
        }),
      );
      const method = await result<{ id: string; version: number }>(
        call("owner", "POST", "/master/methods", {
          code: "PICKUP",
          name: "Customer pickup",
          type: "pickup",
          accountId: null,
          senderProfileId: sender.id,
          productCode: null,
          baseAmount: null,
          baseCurrency: null,
          taxClassId: null,
          transitDays: null,
          insuranceText: null,
          trackingRequired: false,
          mailEnabled: false,
          labelFormat: null,
          defaultPackagingId: null,
        }),
      );
      const { sender: _sender, ...parcel } = f.parcel;
      const pickup = await result<ManagedShipmentView>(
        call("owner", "POST", "/managed", {
          externalKey: randomUUID(),
          deliveryId: delivery.id,
          methodId: method.id,
          methodVersion: method.version,
          parcel,
          lines: [{ lineId, quantity: 1 }],
        }),
      );
      const path = `/${pickup.shipmentId}/dispatch`;
      const command = { externalKey: randomUUID(), confirmed: true };
      expect(
        (
          await call("owner", "POST", path, {
            ...command,
            trackingNumber: "INVALID",
          })
        ).statusCode,
      ).toBe(409);
      expect(await result(call("editor", "POST", path, command))).toMatchObject(
        {
          status: "delivered",
          bookingState: "pickup_completed",
          trackingNumber: null,
          trackingUrl: null,
          labelFileId: null,
          method: {
            type: "pickup",
            carrierId: null,
            accountId: null,
            environment: null,
          },
        },
      );
      await f.run(async (tx) =>
        expect(
          await tx.financeShipment.findUniqueOrThrow({
            where: { id: pickup.shipmentId },
          }),
        ).toMatchObject({ carrier: "", bookingId: null, trackingNumber: null }),
      );
    }, 30_000);

    it("requires an explicit PDF workflow and blocks fixture I/O outside the test runtime", async () => {
      const fixtureId = "synthetic-mode-fixture";
      const unexpected = async (): Promise<never> => {
        throw new Error("The runtime guard must precede fixture I/O");
      };
      setShippingCarrierForTests({
        id: fixtureId,
        idempotentBooking: true,
        lookup: unexpected,
        book: unexpected,
        track: unexpected,
      });

      try {
        const carrier = await result<{ id: string }>(
          call("owner", "POST", "/master/carriers", {
            name: "Synthetic fixture only",
            code: fixtureId,
            logoFileId: null,
            trackingUrlTemplate: null,
          }),
        );
        const account = await result<{ id: string }>(
          call("owner", "POST", "/master/accounts", {
            name: "Synthetic test",
            code: "BOUND-TEST",
            carrierId: carrier.id,
            customerNumber: null,
            contractReference: null,
            connectionId: null,
            environment: "test",
            productCodes: ["test-parcel"],
            capabilities: { tracking: true, pdfLabel: true, insurance: false },
          }),
        );
        const sender = await result<{ id: string }>(
          call("owner", "POST", "/master/senders", {
            code: "BOUND-TEST-SENDER",
            name: "Synthetic sender",
            address: f.parcel.sender,
          }),
        );
        const method = await result<{ id: string; version: number }>(
          call("owner", "POST", "/master/methods", {
            code: "BOUND-TEST-METHOD",
            name: "Synthetic method",
            type: "express",
            accountId: account.id,
            senderProfileId: sender.id,
            productCode: "test-parcel",
            baseAmount: null,
            baseCurrency: null,
            taxClassId: null,
            transitDays: null,
            insuranceText: null,
            trackingRequired: true,
            mailEnabled: false,
            labelFormat: null,
            defaultPackagingId: null,
          }),
        );
        const { delivery, lineId } = await f.run(async (tx, scope) => {
          const offer = await sales.createOffer(tx, scope, {
            ...f.offerInput,
            externalKey: randomUUID(),
          });
          await sales.acceptOffer(tx, scope, offer.id);
          const order = await sales.createOrder(tx, scope, offer.id);
          const lineId = order.lines[0]!.id;
          await sales.reserve(tx, scope, order.id, {
            externalKey: randomUUID(),
            lines: [{ lineId, quantity: 1 }],
          });
          const delivery = await sales.deliver(tx, scope, order.id, {
            externalKey: randomUUID(),
            deliveredOn: "2026-11-29",
            lines: [{ lineId, quantity: 1 }],
          });
          return { delivery, lineId };
        });
        const { sender: _sender, ...parcel } = f.parcel;
        const prepared = await result<ManagedShipmentView>(
          call("owner", "POST", "/managed", {
            externalKey: randomUUID(),
            deliveryId: delivery.id,
            methodId: method.id,
            methodVersion: method.version,
            parcel,
            lines: [{ lineId, quantity: 1 }],
          }),
        );
        expect(prepared.method.environment).toBe("test");
        const noLabelWorkflow = await call(
          "owner",
          "POST",
          `/${prepared.shipmentId}/book`,
        );
        expect(noLabelWorkflow.statusCode).toBe(409);
        expect(noLabelWorkflow.json()).toMatchObject({
          error: { code: "SHIPPING_LABEL_FORMAT_UNSUPPORTED" },
        });
        process.env.EXECUTION_MODE = "live";
        const refused = await call(
          "owner",
          "POST",
          `/${prepared.shipmentId}/book`,
        );
        expect(refused.statusCode).toBe(409);
        expect(refused.json()).toMatchObject({
          error: { code: "SHIPPING_TEST_ACCOUNT_DISABLED" },
        });
        const available = await result<{
          items: ManagedShipmentView["method"][];
        }>(call("owner", "GET", "/methods/options"));
        expect(
          available.items.some(({ methodId }) => methodId === method.id),
        ).toBe(false);
      } finally {
        process.env.EXECUTION_MODE = "test";
        setShippingCarrierForTests(null);
      }
    }, 30_000);
    it("hands over a manual shipment without a carrier account or product", async () => {
      const sender = await result<{ id: string }>(
        call("owner", "POST", "/master/senders", {
          code: "OWN-DISPATCH",
          name: "Own dispatch site",
          address: f.parcel.sender,
        }),
      );
      const order = await f.run(async (tx, scope) => {
        const offer = await sales.createOffer(tx, scope, {
          ...f.offerInput,
          externalKey: "own-delivery-test",
        });
        await sales.acceptOffer(tx, scope, offer.id);
        const row = await sales.createOrder(tx, scope, offer.id);
        await sales.reserve(tx, scope, row.id, {
          externalKey: "own-delivery-reservation",
          lines: [{ lineId: row.lines[0]!.id, quantity: 1 }],
        });
        return row;
      });
      const lineId = order.lines[0]!.id;
      const warehouseId = await f.run(async (tx) => {
        const { stockLocationId } = await tx.financeStockItem.findUniqueOrThrow(
          {
            where: { id: f.itemId },
          },
        );
        expect(stockLocationId).toBeTruthy();
        const location = await tx.inventoryStockLocation.findUniqueOrThrow({
          where: { id: stockLocationId! },
        });
        return location.warehouseId;
      });
      const fields = {
        code: "OWN-DELIVERY",
        name: "Own delivery",
        type: "standard",
        dispatchMode: "manual",
        carrierId: null,
        accountId: null,
        productCode: null,
        warehouseId,
        senderProfileId: sender.id,
        customerInformation: "Call before arrival.",
        baseAmount: null,
        baseCurrency: null,
        taxClassId: null,
        transitDays: 1,
        insuranceText: null,
        trackingRequired: false,
        mailEnabled: false,
        labelFormat: null,
        defaultPackagingId: null,
      };
      expect(
        (await call("editor", "POST", "/master/methods", fields)).statusCode,
      ).toBe(403);
      expect(
        (
          await call("owner", "POST", "/master/methods", {
            ...fields,
            dispatchMode: "api",
          })
        ).statusCode,
      ).toBe(409);
      const method = await result<{ id: string; version: number }>(
        call("owner", "POST", "/master/methods", fields),
      );
      expect(
        await result(call("owner", "POST", "/master/methods", fields)),
      ).toEqual(method);
      const delivery = await f.run((tx, scope) =>
        sales.deliver(tx, scope, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-29",
          lines: [{ lineId, quantity: 1 }],
        }),
      );
      const { sender: _sender, ...parcel } = f.parcel;
      const draft = {
        methodId: method.id,
        methodVersion: method.version,
        externalKey: randomUUID(),
        deliveryId: delivery.id,
        parcel,
        lines: [{ lineId, quantity: 1 }],
      };
      const view = await result<ManagedShipmentView>(
        call("owner", "POST", "/managed", draft),
      );
      expect(view.method).toMatchObject({
        dispatchMode: "manual",
        accountId: null,
        productCode: null,
        warehouseId,
        customerInformation: "Call before arrival.",
      });
      expect(await result(call("owner", "POST", "/managed", draft))).toEqual(
        view,
      );
      expect(
        await result(
          call("owner", "POST", `/${view.shipmentId}/dispatch`, {
            externalKey: randomUUID(),
            confirmed: true,
          }),
        ),
      ).toMatchObject({ bookingState: "managed_dispatched" });
    });
  },
);
