import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import type { ManagedShipmentView } from "../../../packages/schemas/src/logistics-managed-shipment.ts";
import type {
  ShipmentWorkflowDelivery,
  ShipmentWorkflowParcel,
} from "../../../packages/schemas/src/logistics-shipment-workflow.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import { readFinanceSettings } from "../src/modules/finance/contract.ts";
import { setShippingCarrierForTests } from "../src/modules/logistics/carrier.ts";
import * as sales from "../src/modules/sales/service.ts";
import { buildServer } from "../src/server.ts";
import {
  FixtureCarrier,
  shippingFixture,
} from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08-WF.04 outbound parcel lifecycle",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let f: Awaited<ReturnType<typeof shippingFixture>>;
    let temp: string | undefined;
    let cookie = "";
    let requestNo = 0;
    const call = (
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
          cookie,
          [CLIENT_IP_HEADER]: `198.18.39.${++requestNo}`,
          ...(Buffer.isBuffer(payload) && {
            "content-type": "application/octet-stream",
          }),
        },
        ...(payload && { payload }),
      });
    async function result<T>(response: ReturnType<typeof call>): Promise<T> {
      const row = await response;
      expect(row.statusCode, row.body).toBe(200);
      return row.json();
    }
    async function failure(
      response: ReturnType<typeof call>,
      code: string,
      status = 409,
    ) {
      const row = await response;
      expect(row.statusCode, row.body).toBe(status);
      expect(row.json()).toMatchObject({ error: { code } });
    }
    const action = (id: string, suffix = "") =>
      `/workflow/parcels/${id}${suffix}`;
    const panel = (id: string) =>
      result<ShipmentWorkflowDelivery>(
        call("GET", `/workflow/deliveries/${id}`),
      );
    const baselineStock = () =>
      f.run(async (tx) => ({
        movements: await tx.financeStockMovement.count({
          where: { itemId: f.itemId },
        }),
        item: await tx.financeStockItem.findUniqueOrThrow({
          where: { id: f.itemId },
        }),
      }));

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_FINANCE: "true",
        ORBIT_MODULES: "true",
        ORBIT_FILES: "true",
        FILES_BACKEND: "database",
        FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
        ORBIT_LOGISTICS_SHIPMENT_WORKFLOW: "true",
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
    });

    afterAll(async () => {
      setShippingCarrierForTests(null);
      if (temp) rmSync(temp, { recursive: true, force: true });
      await app?.close();
      if (f) await authDb.workspace.delete({ where: { id: f.workspaceId } });
      await closeDatabase();
    });

    async function method(environment: "manual" | "test", carrierCode: string) {
      const carrier = await result<{ id: string }>(
        call("POST", "/master/carriers", {
          code: carrierCode,
          name: "Synthetic carrier",
          logoFileId: null,
          trackingUrlTemplate: null,
        }),
      );
      const account = await result<{ id: string }>(
        call("POST", "/master/accounts", {
          code: `account-${environment}`,
          name: "Synthetic account",
          carrierId: carrier.id,
          contractReference: null,
          customerNumber: null,
          connectionId: null,
          environment,
          productCodes: ["parcel"],
          capabilities: { tracking: true, pdfLabel: true, insurance: false },
        }),
      );
      const sender = await result<{ id: string }>(
        call("POST", "/master/senders", {
          code: `sender-${environment}`,
          name: "Synthetic dispatch site",
          address: f.parcel.sender,
        }),
      );
      return result<{ id: string; version: number }>(
        call("POST", "/master/methods", {
          code: `shipping-${environment}`,
          name: "Synthetic parcel",
          type: "standard",
          accountId: account.id,
          senderProfileId: sender.id,
          productCode: "parcel",
          baseAmount: null,
          baseCurrency: null,
          taxClassId: null,
          transitDays: 2,
          insuranceText: null,
          trackingRequired: true,
          mailEnabled: false,
          labelFormat: "pdf",
          defaultPackagingId: null,
        }),
      );
    }

    it("uses each delivery's capacity, persists one label and handover, and reconciles fixture voids without another write", async () => {
      const pdf = Buffer.from("%PDF-1.4\n% synthetic parcel label\n%%EOF\n");
      temp = mkdtempSync(join(tmpdir(), "orbit-outbound-workflow-"));
      const fixture = new FixtureCarrier(join(temp, "carrier.json"));
      fixture.loseNextVoidResponse = true;
      fixture.unknownVoidLookup = true;
      const book = vi.spyOn(fixture, "book");
      const requestVoid = vi.spyOn(fixture, "void");
      const lookupVoid = vi.spyOn(fixture, "lookupVoid");
      setShippingCarrierForTests(fixture);
      const manual = await method("manual", "workflow-manual");
      const automatic = await method("test", fixture.id);
      const costCurrency = await f.run(async (tx, scope) => (await readFinanceSettings(tx, scope)).settings.baseCurrency);
      const profile = await result<{ id: string; version: number }>(call("POST", "/tariffs/profiles", {
        code: "INTERNAL-TRANSPORT", purpose: "internal",
        draft: { name: "Synthetic internal transport", basis: "net", rules: [
          { code: "BASE", name: "Transport", zoneId: null, enabled: true, priority: 1,
            conditions: {}, effect: { kind: "base", amount: "10.00", currency: costCurrency } },
        ] },
      }));
      const revision = await result<{ id: string }>(call("POST", `/tariffs/profiles/${profile.id}/publish`, {
        version: profile.version, validUntil: null, enabled: true,
      }));
      await result(call("PUT", "/tariffs/profile-bindings", {
        methodId: manual.id, profileId: profile.id, purpose: "internal", channelId: null,
      }));
      const order = await f.replayShopMessage();
      const lineId = order.lines[0]!.id;
      const delivery = await f.run((tx, scope) =>
        sales.deliver(tx, scope, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-29",
          shippingMethodId: manual.id,
          lines: [{ lineId, quantity: 2 }],
        }),
      );
      const stockAtBooking = await baselineStock();
      expect((await panel(delivery.id)).defaults.methodId).toBe(manual.id);
      await failure(
        call(
          "GET",
          `/api/projects/${f.otherProjectId}/finance/shipping/workflow/deliveries/${delivery.id}`,
        ),
        "NOT_FOUND",
        404,
      );
      const { sender: _sender, ...parcel } = f.parcel;
      const prepareInput = (configured: typeof manual, quantity = 1) => ({
        externalKey: randomUUID(),
        deliveryId: delivery.id,
        parcel,
        methodId: configured.id,
        methodVersion: configured.version,
        lines: [{ lineId, quantity }],
      });
      const prepare = async (
        input: ReturnType<typeof prepareInput> & {
          replacesShipmentId?: string;
        },
      ) =>
        (await result<ManagedShipmentView>(call("POST", "/managed", input)))
          .shipmentId;
      const first = await prepare(prepareInput(manual));
      const costPath = `/${first}/costs`;
      expect(await result(call("GET", costPath))).toMatchObject({
        shipmentId: first, orderIds: [order.id], methodId: manual.id, actual: null, packaging: null,
        estimate: { profileId: profile.id, revisionId: revision.id, status: "priced", basis: "net", currency: costCurrency, total: "10.00" },
        transportVariance: null,
      });
      const publicParcel = await panel(delivery.id);
      expect(JSON.stringify(publicParcel)).not.toContain("internalEstimate");
      expect(JSON.stringify(publicParcel)).not.toContain(revision.id);
      await failure(call("GET", `/api/projects/${f.otherProjectId}/finance/shipping${costPath}`), "NOT_FOUND", 404);
      const ownCapacity = {
        expectedVersion: 1,
        parcel: { ...parcel, weightGrams: parcel.weightGrams + 10 },
        lines: [{ lineId, quantity: 2 }],
      };
      const edited = await result<ShipmentWorkflowParcel>(
        call("PATCH", action(first), ownCapacity),
      );
      expect(edited).toMatchObject({
        version: 2,
        parcel: ownCapacity.parcel,
        canEdit: true,
      });
      await failure(
        call("PATCH", action(first), ownCapacity),
        "SHIPMENT_VERSION_CONFLICT",
      );
      await failure(
        call("POST", "/managed", prepareInput(automatic)),
        "SHIPMENT_QUANTITY_EXCEEDED",
      );
      const reduced = await result<ShipmentWorkflowParcel>(
        call("PATCH", action(first), {
          ...ownCapacity,
          expectedVersion: edited.version,
          lines: [{ lineId, quantity: 1 }],
        }),
      );

      const labelPath = `/${first}/label-file?expectedVersion=${reduced.version}`;
      const upload = await result<{ id: string }>(call("PUT", labelPath, pdf));
      expect(await result(call("PUT", labelPath, pdf))).toEqual(upload);
      await failure(
        call(
          "PUT",
          labelPath,
          Buffer.from("%PDF-1.4\n% different PDF\n%%EOF\n"),
        ),
        "SHIPMENT_LABEL_ALREADY_STORED",
      );
      const beforeHandoff = (await panel(delivery.id)).items.find(
        ({ id }) => id === first,
      )!;
      expect(beforeHandoff).toMatchObject({
        version: reduced.version + 1,
        handedOverAt: null,
        labelFileId: upload.id,
        canEdit: false,
        status: "pending",
      });
      expect((await call("GET", `/${first}/label`)).rawPayload).toEqual(pdf);
      expect((await call("GET", `/${first}/label`)).rawPayload).toEqual(pdf);
      expect(book).not.toHaveBeenCalled();
      const handoff = {
        expectedVersion: beforeHandoff.version,
        externalKey: randomUUID(),
        confirmed: true,
        trackingNumber: "MANUAL-001",
        labelFileId: upload.id,
        actualCost: { minorAmount: 1200, currency: costCurrency },
        actualCostBasis: "net",
      };
      const dispatched = await result<ShipmentWorkflowParcel>(
        call("POST", action(first, "/handover"), handoff),
      );
      expect(dispatched).toMatchObject({
        status: "in_transit",
        handedOverAt: expect.any(String),
        canCancel: false,
      });
      expect(
        await result(call("POST", action(first, "/handover"), handoff)),
      ).toEqual(dispatched);
      expect((await result<{ items: unknown[] }>(call("GET", `/costs?methodId=${manual.id}`))).items).toHaveLength(1);
      expect((await result<{ items: unknown[] }>(call("GET", `/costs?orderId=${order.id}`))).items).toHaveLength(1);
      const { email, password } = f.people.editor!;
      const session = await app.inject({
        method: "POST", url: "/api/auth/sign-in/email",
        headers: { origin: process.env.APP_ORIGIN!, [CLIENT_IP_HEADER]: "198.18.39.201" },
        payload: { email, password },
      });
      expect(session.statusCode).toBe(200);
      const setCookies = session.headers["set-cookie"];
      const header = (Array.isArray(setCookies) ? setCookies : [setCookies])
        .map((value) => value!.split(";")[0]).join("; ");
      const editorRoutes = (suffix: string) => app.inject({
        method: "GET", url: `/api/projects/${f.projectId}/finance/shipping/${first}/${suffix}`,
        headers: { origin: process.env.APP_ORIGIN!, cookie: header },
      });
      expect((await editorRoutes("costs")).statusCode).toBe(403);
      const managed = await editorRoutes("method");
      expect(managed.statusCode, managed.body).toBe(200);
      expect(managed.json()).toMatchObject({ actualCost: null });
      expect(managed.body).not.toContain(revision.id);
      const costs = await result<{ items: unknown[] }>(call("GET", `/costs?orderId=${order.id}&methodId=${manual.id}`));
      expect(costs.items).toMatchObject([{
        shipmentId: first,
        actual: { amount: "12.00", currency: costCurrency, basis: "net", source: "manual_handover" },
        estimate: { total: "10.00", currency: costCurrency },
        transportVariance: { amount: "2.00", currency: costCurrency },
      }]);
      await failure(
        call("POST", action(first, "/cancel"), {
          expectedVersion: dispatched.version,
          requestId: randomUUID(),
          reason: "Synthetic attempt after handover",
        }),
        "SHIPMENT_CANCELLATION_UNAVAILABLE",
      );

      const second = await prepare(prepareInput(automatic));
      const booked = await result<ShipmentWorkflowParcel>(
        call("POST", action(second, "/book"), { expectedVersion: 1 }),
      );
      expect(second).not.toBe(first);
      expect(booked).toMatchObject({
        trackingNumber: "TEST-1",
        status: "label_created",
        handedOverAt: null,
        canCancel: true,
      });
      expect(
        await result(
          call("POST", action(second, "/book"), { expectedVersion: 1 }),
        ),
      ).toEqual(booked);
      expect(book).toHaveBeenCalledTimes(1);
      const cancel = {
        expectedVersion: booked.version,
        requestId: randomUUID(),
        reason: "Synthetic void",
      };
      const pending = await result<ShipmentWorkflowParcel>(
        call("POST", action(second, "/cancel"), cancel),
      );
      expect(pending).toMatchObject({
        cancellationState: "void_pending",
        canHandover: false,
        labelFileId: null,
      });
      expect(
        await result(call("POST", action(second, "/cancel"), cancel)),
      ).toEqual(pending);
      expect(requestVoid).toHaveBeenCalledTimes(1);
      expect((await panel(delivery.id)).parcelLines[0]!.remainingQuantity).toBe(
        0,
      );
      await failure(
        call("GET", `/${second}/label`),
        "SHIPMENT_CANCELLED_OR_PENDING",
      );
      expect(
        await result(call("POST", action(second, "/cancel/reconcile"))),
      ).toEqual(pending);
      fixture.unknownVoidLookup = false;
      const cancelled = await result<ShipmentWorkflowParcel>(
        call("POST", action(second, "/cancel/reconcile")),
      );
      expect(cancelled).toMatchObject({
        cancellationState: "cancelled",
        cancellationReason: cancel.reason,
      });
      expect(lookupVoid).toHaveBeenCalledTimes(2);
      expect(lookupVoid.mock.calls[0]).toEqual(requestVoid.mock.calls[0]);
      expect(requestVoid).toHaveBeenCalledTimes(1);
      expect((await panel(delivery.id)).parcelLines[0]!.remainingQuantity).toBe(
        1,
      );

      const replacement = await prepare({
        ...prepareInput(manual),
        replacesShipmentId: second,
      });
      expect((await panel(delivery.id)).items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: first, status: "in_transit" }),
          expect.objectContaining({
            id: second,
            cancellationState: "cancelled",
          }),
          expect.objectContaining({
            id: replacement,
            replacesShipmentId: second,
            status: "pending",
          }),
        ]),
      );
      await failure(
        call("POST", "/managed", {
          ...prepareInput(manual),
          replacesShipmentId: second,
        }),
        "SHIPMENT_REPLACEMENT_EXISTS",
      );
      await result(
        call("PUT", `/${replacement}/label-file?expectedVersion=1`, pdf),
      );
      await failure(
        call(
          "PUT",
          `/${replacement}/label-file`,
          Buffer.from("%PDF-1.4\n% different PDF\n%%EOF\n"),
        ),
        "SHIPMENT_LABEL_ALREADY_STORED",
      );
      const externalVoid = {
        expectedVersion: 2,
        requestId: randomUUID(),
        reason: "Synthetic carrier void",
      };
      await failure(
        call("POST", action(replacement, "/cancel"), externalVoid),
        "SHIPMENT_EXTERNAL_VOID_CONFIRMATION_REQUIRED",
      );
      expect(
        await result(
          call("POST", action(replacement, "/cancel"), {
            ...externalVoid,
            externalConfirmation: "EXTERNAL-VOID-001",
          }),
        ),
      ).toMatchObject({ cancellationState: "cancelled" });

      const relabelled = await prepare({
        ...prepareInput(automatic),
        replacesShipmentId: replacement,
      });
      book.mockRejectedValueOnce(new Error("Synthetic interrupted booking"));
      const uncertain = await result<ShipmentWorkflowParcel>(
        call("POST", action(relabelled, "/book"), { expectedVersion: 1 }),
      );
      expect(uncertain).toMatchObject({
        bookingState: "uncertain",
        canBook: false,
      });
      const recovered = await result<ShipmentWorkflowParcel>(
        call("POST", action(relabelled, "/book/reconcile")),
      );
      expect(recovered).toMatchObject({
        bookingState: "pending",
        canBook: true,
      });
      expect(book).toHaveBeenCalledTimes(2);
      const relabelledBooking = await result<ShipmentWorkflowParcel>(
        call("POST", action(relabelled, "/book"), {
          expectedVersion: recovered.version,
        }),
      );
      const automaticHandover = {
        expectedVersion: relabelledBooking.version,
        externalKey: randomUUID(),
        confirmed: true,
      };
      const handedOver = await result<ShipmentWorkflowParcel>(
        call("POST", action(relabelled, "/handover"), automaticHandover),
      );
      expect(handedOver).toMatchObject({
        status: "in_transit",
        bookingState: "booked",
        trackingNumber: relabelledBooking.trackingNumber,
        labelFileId: relabelledBooking.labelFileId,
        handedOverAt: expect.any(String),
      });
      expect(
        await result(
          call("POST", action(relabelled, "/handover"), automaticHandover),
        ),
      ).toEqual(handedOver);
      expect(book).toHaveBeenCalledTimes(3);
      expect(book.mock.calls[2]![0]).toBe(book.mock.calls[1]![0]);
      expect(fixture.data().attempts).toBe(2);
      expect(Object.keys(fixture.data().voids ?? {})).toHaveLength(1);
      expect(await baselineStock()).toEqual(stockAtBooking);
    });
  },
);
