import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import type {
  ShipmentWorkflowBatchAction,
  ShipmentWorkflowBatchPreviewInput,
} from "../../../packages/schemas/src/logistics-shipment-batch.ts";
import {
  shipmentWorkflowBatch,
  shipmentWorkflowBatchPreview,
  shipmentWorkflowBatchPreviewInput,
} from "../../../packages/schemas/src/logistics-shipment-batch.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import { setShippingCarrierForTests } from "../src/modules/logistics/carrier.ts";
import { prepareManagedShipment } from "../src/modules/logistics/managed-shipment.ts";
import {
  saveShippingAccount,
  saveShippingCarrier,
  saveShippingMethod,
  saveShippingSender,
} from "../src/modules/logistics/shipping-master.ts";
import {
  runShipmentWorkflowTracking,
  shipmentWorkflowTrackingTask,
} from "../src/modules/logistics/workflow-tracking.ts";
import { registeredPeriodicTasks } from "../src/platform/modules/contributions.ts";
import * as sales from "../src/modules/sales/service.ts";
import { buildServer } from "../src/server.ts";
import {
  FixtureCarrier,
  shippingFixture,
} from "./fixtures/customer-shipping.ts";

it("validates explicit unique parcel IDs, confirmation scope and batch bounds", () => {
  const entry = { shipmentId: randomUUID(), version: 1 };
  const check = (entries: object[]) =>
    shipmentWorkflowBatchPreviewInput.safeParse({ action: "book", entries })
      .success;
  expect(check([])).toBe(false);
  expect(
    check(
      Array.from({ length: 26 }, () => ({
        ...entry,
        shipmentId: randomUUID(),
      })),
    ),
  ).toBe(false);
  expect(
    check([entry, { ...entry, shipmentId: entry.shipmentId.toUpperCase() }]),
  ).toBe(false);
  expect(check([{ ...entry, trackingNumber: "MANUAL-1" }])).toBe(false);
  expect(check([entry])).toBe(true);
});

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08-WF.04 batch actions and tracking",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let temp: string;
    let ip = 0;
    const cookies = new Map<string, string>();
    const call = (
      who: string,
      method: "POST" | "GET",
      suffix: string,
      payload?: object,
      projectId = fixture.projectId,
    ) =>
      app.inject({
        method,
        url: suffix.startsWith("/api/")
          ? suffix
          : `/api/projects/${projectId}/finance/shipping/workflow/batches${suffix}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(who) ?? "",
          [CLIENT_IP_HEADER]: `198.18.39.${++ip}`,
        },
        ...(payload && { payload }),
      });

    beforeAll(async () => {
      vi.stubEnv("ORBIT_FINANCE", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("ORBIT_FILES", "true");
      vi.stubEnv("FILES_BACKEND", "database");
      vi.stubEnv("FILES_ENCRYPTION_KEY", randomBytes(32).toString("hex"));
      vi.stubEnv("ORBIT_LOGISTICS_SHIPMENT_WORKFLOW", "true");
      vi.stubEnv("EXECUTION_MODE", "test");
      vi.stubEnv("ENABLE_EXTERNAL_WRITES", "false");
      temp = await mkdtemp(join(tmpdir(), "orbit-shipment-batches-"));
      fixture = await shippingFixture();
      app = await buildServer();
      for (const who of ["owner", "editor", "viewer"]) {
        const { email, password } = fixture.people[who]!;
        const response = await call("", "POST", "/api/auth/sign-in/email", {
          email,
          password,
        });
        expect(response.statusCode, response.body).toBe(200);
        const setCookie = response.headers["set-cookie"];
        cookies.set(
          who,
          (Array.isArray(setCookie) ? setCookie : [setCookie])
            .map((value) => value!.split(";")[0])
            .join("; "),
        );
      }
    });

    afterAll(async () => {
      setShippingCarrierForTests(null);
      await app?.close();
      if (fixture)
        await authDb.workspace.delete({ where: { id: fixture.workspaceId } });
      await closeDatabase();
      if (temp) await rm(temp, { recursive: true, force: true });
      vi.unstubAllEnvs();
    });

    async function approve(
      action: ShipmentWorkflowBatchAction,
      entries: ShipmentWorkflowBatchPreviewInput["entries"],
    ) {
      const input = { action, entries };
      const response = await call("owner", "POST", "/preview", input);
      expect(response.statusCode, response.body).toBe(200);
      const preview = shipmentWorkflowBatchPreview.parse(response.json());
      return {
        input: {
          ...input,
          id: randomUUID(),
          confirmed: true,
          approvalHash: preview.approvalHash,
        },
        preview,
      };
    }

    it("preserves mixed outcomes and reconciles ambiguous booking without another carrier write", async () => {
      const provider = new FixtureCarrier(join(temp, "carrier-ledger.json"));
      const trackingTime = new Date(Date.now() + 1_000).toISOString();
      const track = vi.spyOn(provider, "track").mockResolvedValue([
        {
          externalKey: "fixture-scan",
          state: "in_transit",
          occurredAt: trackingTime,
        },
      ]);
      setShippingCarrierForTests(provider);
      const order = await fixture.replayShopMessage();
      const lineId = order.lines[0]!.id;
      const delivery = await fixture.run((tx, scope) =>
        sales.deliver(tx, scope, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-29",
          lines: [{ lineId, quantity: 2 }],
        }),
      );
      const movements = await fixture.run((tx) =>
        tx.financeStockMovement.count(),
      );
      const { sender: address, ...parcel } = fixture.parcel;
      const parcels = await fixture.run(async (tx, scope) => {
        const carrier = await saveShippingCarrier(tx, scope, {
          code: provider.id.toUpperCase(),
          name: "Fixture carrier",
          logoFileId: null,
          trackingUrlTemplate: null,
        });
        const sender = await saveShippingSender(tx, scope, {
          code: "FIXTURE-SENDER",
          name: "Fixture sender",
          address,
        });
        const ids: string[] = [];
        for (const [index, tracking] of [true, false].entries()) {
          const account = await saveShippingAccount(tx, scope, {
            code: `FIXTURE-ACCOUNT-${index}`,
            name: "Fixture account",
            carrierId: carrier.id,
            customerNumber: null,
            contractReference: null,
            connectionId: null,
            environment: "test",
            productCodes: ["fixture-parcel"],
            capabilities: { tracking, pdfLabel: true, insurance: false },
          });
          const method = await saveShippingMethod(tx, scope, {
            code: `FIXTURE-METHOD-${index}`,
            name: "Fixture method",
            type: "standard",
            accountId: account.id,
            senderProfileId: sender.id,
            productCode: "fixture-parcel",
            baseAmount: null,
            baseCurrency: null,
            taxClassId: null,
            transitDays: null,
            insuranceText: null,
            trackingRequired: tracking,
            mailEnabled: false,
            labelFormat: "pdf",
            defaultPackagingId: null,
          });
          const prepared = await prepareManagedShipment(tx, scope, {
            externalKey: randomUUID(),
            deliveryId: delivery.id,
            methodId: method.id,
            methodVersion: method.version,
            parcel,
            lines: [{ lineId, quantity: 1 }],
          });
          ids.push(prepared.shipmentId);
        }
        return ids;
      });
      const selected = await fixture.run(async (tx) =>
        (
          await tx.financeShipment.findMany({ where: { id: { in: parcels } } })
        ).map(({ id: shipmentId, workflowVersion: version }) => ({
          shipmentId,
          version,
        })),
      );
      const missing = { shipmentId: randomUUID(), version: 1 };
      const { input, preview } = await approve("book", [...selected, missing]);
      expect(preview.entries.map(({ status }) => status)).toEqual([
        "ready",
        "ready",
        "failed",
      ]);
      expect(
        (
          await call("viewer", "POST", "/preview", {
            action: "book",
            entries: selected,
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (await call("owner", "POST", "", { ...input, confirmed: false }))
          .statusCode,
      ).toBe(400);
      expect(
        (
          await call("owner", "POST", "", {
            ...input,
            approvalHash: "0".repeat(64),
          })
        ).statusCode,
      ).toBe(409);

      provider.loseNextResponse = true;
      let markBookingStarted!: () => void;
      const bookingStarted = new Promise<void>((resolve) => {
        markBookingStarted = resolve;
      });
      let releaseBooking!: () => void;
      const bookingReleased = new Promise<void>((resolve) => {
        releaseBooking = resolve;
      });
      const book = provider.book.bind(provider);
      vi.spyOn(provider, "book").mockImplementationOnce(async (...args) => {
        markBookingStarted();
        await bookingReleased;
        return book(...args);
      });
      const bookingRequest = call("owner", "POST", "", input);
      try {
        expect(
          await Promise.race([
            bookingStarted.then(() => true),
            bookingRequest.then(() => false),
          ]),
        ).toBe(true);
        const duplicate = await call("owner", "POST", "", input);
        expect(duplicate.statusCode, duplicate.body).toBe(200);
        expect(
          shipmentWorkflowBatch
            .parse(duplicate.json())
            .entries.map(({ status }) => status),
        ).toEqual(["processing", "ready", "failed"]);
        expect(provider.data().attempts).toBe(0);
      } finally {
        releaseBooking();
      }
      const booked = await bookingRequest;
      expect(booked.statusCode, booked.body).toBe(200);
      const result = shipmentWorkflowBatch.parse(booked.json());
      expect(result.entries.map(({ status }) => status)).toEqual([
        "unknown",
        "succeeded",
        "failed",
      ]);
      expect(provider.data().attempts).toBe(2);
      expect((await call("owner", "POST", "", input)).json()).toEqual(result);
      expect(
        (await call("owner", "POST", "", { ...input, entries: [missing] }))
          .statusCode,
      ).toBe(409);
      expect((await call("editor", "GET", `/${input.id}`)).statusCode).toBe(
        404,
      );
      expect(
        (
          await call(
            "owner",
            "GET",
            `/${input.id}`,
            undefined,
            fixture.otherProjectId,
          )
        ).statusCode,
      ).toBe(404);
      provider.unknownLookup = true;
      const unresolved = await call("owner", "POST", `/${input.id}/resume`);
      expect(unresolved.statusCode, unresolved.body).toBe(200);
      expect(
        shipmentWorkflowBatch.parse(unresolved.json()).entries[0]?.status,
      ).toBe("unknown");
      expect(provider.data().attempts).toBe(2);
      provider.unknownLookup = false;
      const reconciled = await call("owner", "POST", `/${input.id}/resume`);
      expect(reconciled.statusCode, reconciled.body).toBe(200);
      expect(
        shipmentWorkflowBatch
          .parse(reconciled.json())
          .entries.map(({ status }) => status),
      ).toEqual(["succeeded", "succeeded", "failed"]);
      expect(provider.data().attempts).toBe(2);

      const printSelection = await fixture.run(async (tx) =>
        (
          await tx.financeShipment.findMany({ where: { id: { in: parcels } } })
        ).map(({ id: shipmentId, workflowVersion: version }) => ({
          shipmentId,
          version,
        })),
      );
      const { input: printInput } = await approve("print", printSelection);
      const printed = await call("owner", "POST", "", printInput);
      expect(printed.statusCode, printed.body).toBe(200);
      const printedEntries = shipmentWorkflowBatch.parse(
        printed.json(),
      ).entries;
      expect(printedEntries.map(({ status }) => status)).toEqual([
        "succeeded",
        "succeeded",
      ]);
      expect(
        new Set(printedEntries.map(({ labelFileId }) => labelFileId)).size,
      ).toBe(2);
      expect(provider.data().attempts).toBe(2);

      const handoverSelection = printSelection.filter(
        ({ shipmentId }) => shipmentId === parcels[1],
      );
      const { input: handoverInput, preview: handoverPreview } = await approve(
        "handover",
        handoverSelection,
      );
      expect(handoverPreview.entries[0]?.status).toBe("ready");
      const handedOver = await call("owner", "POST", "", handoverInput);
      expect(handedOver.statusCode, handedOver.body).toBe(200);
      expect(
        shipmentWorkflowBatch.parse(handedOver.json()).entries[0]?.status,
      ).toBe("succeeded");
      expect((await call("owner", "POST", "", handoverInput)).json()).toEqual(
        handedOver.json(),
      );
      expect(
        await fixture.run((tx) =>
          tx.financeTrackingEvent.count({
            where: {
              shipmentId: parcels[1],
              externalKey: `managed:handoff:${parcels[1]}`,
            },
          }),
        ),
      ).toBe(1);
      expect(await fixture.run((tx) => tx.financeStockMovement.count())).toBe(
        movements,
      );

      const stalePrint = await call("owner", "POST", "", {
        ...printInput,
        id: randomUUID(),
      });
      expect(stalePrint.statusCode).toBe(409);
      expect(stalePrint.json()).toMatchObject({
        error: { code: "SHIPMENT_BATCH_PREVIEW_CHANGED" },
      });

      const worker = { ...fixture.scope(), userId: "worker" };
      expect(
        registeredPeriodicTasks(new Set(["logistics"])).map(({ name }) => name),
      ).toContain(shipmentWorkflowTrackingTask.name);
      vi.stubEnv("ORBIT_LOGISTICS_SHIPMENT_WORKFLOW", "false");
      await shipmentWorkflowTrackingTask.run(worker);
      expect(track).not.toHaveBeenCalled();
      vi.stubEnv("ORBIT_LOGISTICS_SHIPMENT_WORKFLOW", "true");
      await Promise.all([
        shipmentWorkflowTrackingTask.run(worker),
        shipmentWorkflowTrackingTask.run(worker),
      ]);
      expect(track).toHaveBeenCalledTimes(1);
      await shipmentWorkflowTrackingTask.run(worker);
      expect(track).toHaveBeenCalledTimes(1);
      const events = await fixture.run((tx) =>
        tx.financeTrackingEvent.findMany({
          where: { shipmentId: { in: parcels }, externalKey: "fixture-scan" },
        }),
      );
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        shipmentId: parcels[0],
        state: "in_transit",
        notified: true,
      });
      await runShipmentWorkflowTracking(
        worker,
        new Date(Date.now() + 6 * 60_000),
      );
      expect(track).toHaveBeenCalledTimes(2);
      expect(
        await fixture.run((tx) =>
          tx.financeTrackingEvent.count({
            where: { shipmentId: parcels[0], externalKey: "fixture-scan" },
          }),
        ),
      ).toBe(1);
    });
  },
);
