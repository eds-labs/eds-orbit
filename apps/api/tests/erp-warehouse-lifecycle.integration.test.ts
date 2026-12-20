import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import { setShippingCarrierForTests } from "../src/modules/logistics/carrier.ts";
import { buildServer } from "../src/server.ts";
import {
  FixtureCarrier,
  shippingFixture,
} from "./fixtures/customer-shipping.ts";

type Identified = { id: string };
type Count = Identified & {
  version: number;
  status: string;
  lines: Array<{ id: string; itemId: string; movementId: string | null }>;
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP04.11 integrated warehouse lifecycle",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let carrier: FixtureCarrier;
    let folder: string;
    let requestNo = 0;
    const cookies = new Map<string, string>();

    function request(
      method: "POST" | "GET" | "PUT",
      path: string,
      payload?: object | Buffer,
      who = "owner",
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method,
        url: path.startsWith("/api/")
          ? path
          : `/api/projects/${projectId}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(who) ?? "",
          [CLIENT_IP_HEADER]: `198.18.92.${++requestNo}`,
          ...(Buffer.isBuffer(payload)
            ? { "content-type": "application/octet-stream" }
            : {}),
        },
        ...(payload ? { payload } : {}),
      });
    }

    async function result<T = unknown>(
      response: ReturnType<typeof request>,
    ): Promise<T> {
      const row = await response;
      expect(row.statusCode, row.body).toBe(200);
      return row.json<T>();
    }

    const get = <T = unknown>(path: string) => result<T>(request("GET", path));
    const post = <T = unknown>(path: string, payload: object) =>
      result<T>(request("POST", path, payload));

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_PURCHASING: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        ORBIT_FILES: "true",
        FILES_BACKEND: "database",
        FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      fixture = await shippingFixture();
      async function enableModules(projectId: string, modules: string[]) {
        await fixture.run(
          async (tx, scope) => {
            for (const moduleId of modules) {
              const key = {
                workspaceId: scope.workspaceId,
                projectId,
                moduleId,
              };
              await tx.projectModule.upsert({
                where: { workspaceId_projectId_moduleId: key },
                create: { ...key, enabled: true, moduleVersion: "1.0.0" },
                update: { enabled: true },
              });
            }
          },
          "owner",
          projectId,
        );
      }
      await enableModules(fixture.projectId, ["purchasing", "inventory"]);
      await enableModules(fixture.otherProjectId, ["inventory"]);
      app = await buildServer();
      folder = mkdtempSync(join(tmpdir(), "orbit-warehouse-lifecycle-"));
      carrier = new FixtureCarrier(join(folder, "carrier.json"));
      setShippingCarrierForTests(carrier);
      for (const who of ["owner", "viewer"]) {
        const { email, password } = fixture.people[who]!;
        const response = await request("POST", "/api/auth/sign-in/email", {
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
      if (carrier) setShippingCarrierForTests(null);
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
      if (folder) rmSync(folder, { recursive: true, force: true });
      vi.unstubAllEnvs();
    });

    it("reconciles one purchased article from two bins through reserve, pick, parcel, inspected return, transfer and count", async () => {
      expect(
        (await request("GET", "/inventory/warehouses", undefined, "anonymous"))
          .statusCode,
      ).toBe(401);
      const warehouseId = randomUUID();
      const warehouse = "/inventory/warehouses/" + warehouseId;
      await post("/inventory/warehouses", {
        id: warehouseId,
        code: "AP04-RECON",
        name: "Synthetic warehouse",
      });
      const article = await post<Identified>("/inventory/articles", {
        sku: "AP04-LIFECYCLE",
        name: "Synthetic lifecycle article",
        baseUnitCode: "piece",
        activate: true,
      });
      const articlePath = "/inventory/articles/" + article.id;
      const bin = async (code: string) => {
        const id = randomUUID();
        await post(warehouse + "/locations", { id, code, name: code });
        const positioned = await post<{
          positions: Array<{ id: string; locationId: string }>;
        }>(articlePath + "/positions", { locationId: id });
        return {
          id,
          itemId: positioned.positions.find((row) => row.locationId === id)!.id,
        };
      };
      const source = await bin("SOURCE");
      const target = await bin("TARGET");
      expect(source.itemId).not.toBe(target.itemId);

      const supplierPartner = await fixture.run((tx, scope) =>
        tx.financeCounterparty.create({
          data: {
            id: randomUUID(),
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            name: "Synthetic lifecycle supplier",
            normalizedName: "synthetic lifecycle supplier",
          },
        }),
      );
      const denied = await request("POST", "/purchasing/suppliers", {
        partnerId: supplierPartner.id,
      });
      expect(denied.statusCode).toBe(403);
      expect(denied.json()).toMatchObject({
        error: { code: "MODULE_ENTITLEMENT_REQUIRED" },
      });
      vi.stubEnv("ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID", fixture.workspaceId);
      const supplier = await post<Identified>("/purchasing/suppliers", {
        partnerId: supplierPartner.id,
      });
      const sourcePath = `/purchasing/suppliers/${supplier.id}/sources`;
      const listing = await post<Identified & { version: number }>(sourcePath, {
        articleId: article.id,
        supplierSku: "FIXTURE",
      });
      const price = await post<Identified & { sourceVersion: number }>(
        `${sourcePath}/${listing.id}/prices`,
        {
          version: listing.version,
          currency: "EUR",
          net: "12",
          unitCode: "piece",
          validFrom: "2026-01-01",
        },
      );
      const purchaseDraft = await post<Identified>("/purchasing/order-drafts", {
        requestId: randomUUID(),
        supplierId: supplier.id,
        currency: "EUR",
        priceOn: "2026-12-01",
        language: "en",
        lines: [
          {
            sourceId: listing.id,
            expectedSourceVersion: price.sourceVersion,
            expectedPriceId: price.id,
            unitCode: "piece",
            quantity: "10",
          },
        ],
      });
      const purchase = await post<Identified & { lines: Identified[] }>(
        `/purchasing/order-drafts/${purchaseDraft.id}/issue`,
        {
          requestId: randomUUID(),
          shipTo: fixture.parcel.sender,
        },
      );
      const purchasePath = "/purchasing/orders/" + purchase.id;
      const goods = {
        requestId: randomUUID(),
        lines: [
          {
            orderLineId: purchase.lines[0]!.id,
            stockPositionId: source.itemId,
            quantity: "10",
          },
        ],
      };
      const goodsReceipt = await post<
        Identified & { lines: { movementId: string }[] }
      >(purchasePath + "/receipts", goods);
      expect(await post(purchasePath + "/receipts", goods)).toMatchObject({
        id: goodsReceipt.id,
      });
      const changedReceipt = {
        ...goods,
        lines: [{ ...goods.lines[0]!, quantity: "9" }],
      };
      expect(
        (await request("POST", purchasePath + "/receipts", changedReceipt))
          .statusCode,
      ).toBe(409);
      expect(await get(purchasePath)).toMatchObject({
        status: "completed",
        lines: [{ receivedBaseQuantity: 10, remainingBaseQuantity: 0 }],
      });

      const stock = () =>
        fixture.run(async (tx) => {
          const rows = await tx.financeStockItem.findMany({
            where: { id: { in: [source.itemId, target.itemId] } },
            select: {
              id: true,
              onHand: true,
              inspectionOnHand: true,
              reserved: true,
              stockLocationId: true,
            },
          });
          return [source, target].map(({ itemId }) =>
            rows.find(({ id }) => id === itemId)!,
          );
        });
      expect(await stock()).toMatchObject([
        { onHand: 10, stockLocationId: source.id },
        { onHand: 0, stockLocationId: target.id },
      ]);

      const offer = await post<Identified>("/finance/sales/offers", {
        ...fixture.offerInput,
        externalKey: randomUUID(),
        snapshot: {
          ...fixture.offerInput.snapshot,
          lines: [
            {
              ...fixture.offerInput.snapshot.lines[0]!,
              itemId: source.itemId,
              quantity: 6,
            },
          ],
        },
      });
      const offerPath = `/finance/sales/offers/${offer.id}`;
      await result(request("POST", offerPath + "/accept"));
      const order = await post<Identified & { lines: Identified[] }>(
        offerPath + "/order",
        {},
      );
      const lineId = order.lines[0]!.id;
      const orderPath = `/finance/sales/orders/${order.id}`;
      await post(orderPath + "/reserve", {
        externalKey: randomUUID(),
        lines: [{ lineId, quantity: 6 }],
      });
      const pickPath = `/finance/sales/orders/${order.id}/pick-list`;
      expect(await stock()).toMatchObject([
        { onHand: 10, reserved: 6 },
        { onHand: 0, reserved: 0 },
      ]);
      expect(
        (await request("POST", pickPath + "/preview", {}, "viewer")).statusCode,
      ).toBe(403);

      const parcels: Array<{
        id: string;
        deliveryId: string;
        externalKey: string;
        quantity: number;
        labelFileId: string;
      }> = [];
      for (const quantity of [4, 2]) {
        const lines = [{ lineId, quantity }];
        const preview = await post<{ previewToken: string }>(
          pickPath + "/preview",
          { lines },
        );
        await post(pickPath + "/confirm", {
          lines,
          previewToken: preview.previewToken,
          requestId: randomUUID(),
        });
        const externalKey = randomUUID();
        const delivery = await post<Identified>(orderPath + "/deliver", {
          externalKey,
          deliveredOn: "2026-11-29",
          lines,
        });
        const shipment = await post<Identified>("/finance/shipping", {
          externalKey: randomUUID(),
          deliveryId: delivery.id,
          carrier: carrier.id,
          service: "test-parcel",
          parcel: fixture.parcel,
          lines,
        });
        const booked = await post<Identified & { labelFileId: string }>(
          `/finance/shipping/${shipment.id}/book`,
          {},
        );
        expect(booked).toMatchObject({
          id: shipment.id,
          labelFileId: expect.any(String),
        });
        expect(
          await get(`/finance/shipping/deliveries/${delivery.id}/parcel-lines`),
        ).toMatchObject({
          items: [
            {
              lineId,
              deliveredQuantity: quantity,
              assignedQuantity: quantity,
              remainingQuantity: 0,
            },
          ],
        });
        parcels.push({
          id: shipment.id,
          deliveryId: delivery.id,
          externalKey,
          quantity,
          labelFileId: booked.labelFileId,
        });
      }
      expect(await get(orderPath)).toMatchObject({
        lines: [
          {
            id: lineId,
            itemId: source.itemId,
            reserved: 0,
            delivered: 6,
            outstanding: 0,
          },
        ],
      });
      expect(new Set(parcels.map(({ labelFileId }) => labelFileId)).size).toBe(
        2,
      );
      expect(carrier.data().attempts).toBe(2);
      expect(await stock()).toMatchObject([
        { onHand: 4, reserved: 0 },
        { onHand: 0, reserved: 0 },
      ]);

      // A manual return first affects stock when the warehouse receives it.
      const origin = parcels[0]!;
      const returned = await post<Identified & { shipmentId: string }>(
        "/finance/returns",
        {
          externalKey: randomUUID(),
          originShipmentId: origin.id,
          labelMode: "manual",
          reason: "Synthetic return",
          customerMessage: "Synthetic inspected parcel",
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
        },
      );
      const returnPath = "/finance/returns/" + returned.id;
      const pdf = Buffer.from(
        "%PDF-1.4\n% Synthetic lifecycle return\n%%EOF\n",
      );
      await result(request("PUT", returnPath + "/label-file", pdf));
      await post(returnPath + "/external-dispatch", {
        externalKey: randomUUID(),
        confirmed: true,
        trackingNumber: "LIFECYCLE-RETURN",
      });
      expect(await stock()).toMatchObject([
        { onHand: 4, inspectionOnHand: 0 },
        { onHand: 0, inspectionOnHand: 0 },
      ]);
      const returnReceipt = await post<Identified>(returnPath + "/receipts", {
        requestId: randomUUID(),
        confirmed: true,
        lines: [{ lineId, quantity: 1 }],
      });
      expect(await stock()).toMatchObject([
        { onHand: 4, inspectionOnHand: 1 },
        { onHand: 0, inspectionOnHand: 0 },
      ]);
      expect(await get(articlePath)).toMatchObject({
        projectPhysicalOnHand: 5,
        positions: expect.arrayContaining([
          expect.objectContaining({
            id: source.itemId,
            onHand: 4,
            inspectionOnHand: 1,
            available: 4,
          }),
        ]),
      });
      const disposition = await post<Identified>(returnPath + "/dispositions", {
        requestId: randomUUID(),
        confirmed: true,
        lines: [
          {
            receiptId: returnReceipt.id,
            lineId,
            quantity: 1,
            result: "good",
            decision: "restock",
            reason: "Synthetic inspection",
          },
        ],
      });
      expect(await stock()).toMatchObject([
        { onHand: 5, inspectionOnHand: 0 },
        { onHand: 0, inspectionOnHand: 0 },
      ]);

      expect(carrier.data().attempts).toBe(2);

      const move = {
        sourceItemId: source.itemId,
        destinationItemId: target.itemId,
        mode: "direct",
        quantity: 2,
        reason: "Synthetic transfer",
      };
      const transferPath = "/inventory/stock-transfers";
      expect(
        (await request("POST", transferPath + "/preview", move, "viewer"))
          .statusCode,
      ).toBe(403);
      const plan = await post<{ previewToken: string }>(
        transferPath + "/preview",
        move,
      );
      const transfer = await post<{
        transfer: Identified;
        movementIds: string[];
      }>(transferPath, {
        ...move,
        requestId: randomUUID(),
        previewToken: plan.previewToken,
      });
      expect(
        await get(`${transferPath}?articleId=${article.id}`),
      ).toMatchObject({
        transitQuantity: 0,
        items: [
          {
            id: transfer.transfer.id,
            sourceItemId: source.itemId,
            destinationItemId: target.itemId,
            status: "received",
            quantity: 2,
          },
        ],
      });
      expect(await stock()).toMatchObject([
        { onHand: 3, stockLocationId: source.id },
        { onHand: 2, stockLocationId: target.id },
      ]);

      const count = await post<Count>("/inventory/counts", {
        requestId: randomUUID(),
        warehouseId,
        kind: "scheduled",
        scheduledOn: "2020-01-01",
        itemIds: [source.itemId, target.itemId],
        blind: true,
        reason: "Synthetic warehouse count",
      });
      const countPath = "/inventory/counts/" + count.id;
      expect(
        (
          await request(
            "GET",
            countPath,
            undefined,
            "owner",
            fixture.otherProjectId,
          )
        ).statusCode,
      ).toBe(404);
      const started = await post<Count>(countPath + "/start", {
        requestId: randomUUID(),
        version: count.version,
        reason: "Open count",
      });
      const observed = await post<Count>(countPath + "/observe", {
        requestId: randomUUID(),
        version: started.version,
        reason: "One missing at target",
        lines: started.lines.map(({ id, itemId }) => ({
          id,
          onHand: itemId === source.itemId ? 3 : 1,
          inspectionOnHand: 0,
        })),
      });
      const approval = {
        requestId: randomUUID(),
        version: observed.version,
        reason: "Confirm observed variance",
      };
      const closed = await post<Count>(countPath + "/approve", approval);
      expect(await post(countPath + "/approve", approval)).toEqual(closed);
      expect(closed.status).toBe("closed");

      // Each position starts at zero, so its ending balances must equal the journal sums.
      const persisted = await stock();
      expect(persisted).toMatchObject([
        {
          id: source.itemId,
          stockLocationId: source.id,
          onHand: 3,
          inspectionOnHand: 0,
          reserved: 0,
        },
        {
          id: target.itemId,
          stockLocationId: target.id,
          onHand: 1,
          inspectionOnHand: 0,
          reserved: 0,
        },
      ]);
      await fixture.run(async (tx) => {
        const movements = await tx.financeStockMovement.findMany({
          where: { itemId: { in: [source.itemId, target.itemId] } },
        });
        expect(movements).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              workspaceId: fixture.workspaceId,
              projectId: fixture.projectId,
              reservedDelta: 6,
            }),
          ]),
        );
        expect(
          movements.every(
            ({ workspaceId, projectId }) =>
              workspaceId === fixture.workspaceId &&
              projectId === fixture.projectId,
          ),
        ).toBe(true);
        const inspectionMovement = movements.find(
          ({ reason, inspectionDelta }) =>
            reason === `${returnReceipt.id}:${lineId}:${source.itemId}` &&
            inspectionDelta === 1,
        );
        expect(inspectionMovement).toMatchObject({
          itemId: source.itemId,
          delta: 0,
          reservedDelta: 0,
        });
        expect(movements).toContainEqual(
          expect.objectContaining({
            itemId: source.itemId,
            reason: inspectionMovement?.externalKey,
            delta: 1,
            inspectionDelta: -1,
          }),
        );
        expect(
          await tx.inventoryStockTransferEvent.findFirst({
            where: { transferId: transfer.transfer.id },
          }),
        ).toMatchObject({
          outMovementId: transfer.movementIds[0],
          inMovementId: transfer.movementIds[1],
        });
        const auditTrail: Array<[action: string, resourceId: string]> = [
          ["purchasing.receipt.posted", goodsReceipt.id],
          ...parcels.flatMap<[string, string]>(({ id, deliveryId }) => [
            ["sales.delivered", deliveryId],
            ["shipping.booked", id],
          ]),
          ["shipping.return_receipt_recorded", returned.id],
          ["shipping.return_disposition_recorded", disposition.id],
          ["inventory.count.approve", closed.id],
        ];
        expect(
          await tx.auditEvent.findMany({
            where: { resourceId: { in: auditTrail.map(([, id]) => id) } },
            select: {
              action: true,
              resourceId: true,
              actorId: true,
              projectId: true,
            },
          }),
        ).toEqual(
          expect.arrayContaining(
            auditTrail.map(([action, resourceId]) => ({
              action,
              resourceId,
              actorId: fixture.people.owner!.id,
              projectId: fixture.projectId,
            })),
          ),
        );
        for (const position of persisted) {
          const sum = (field: "delta" | "inspectionDelta" | "reservedDelta") =>
            movements
              .filter(({ itemId }) => itemId === position.id)
              .reduce((total, row) => total + row[field], 0);
          expect([
            sum("delta"),
            sum("inspectionDelta"),
            sum("reservedDelta"),
          ]).toEqual([
            position.onHand,
            position.inspectionOnHand,
            position.reserved,
          ]);
        }
        expect(movements).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              id: goodsReceipt.lines[0]?.movementId,
              itemId: source.itemId,
              delta: 10,
              kind: "receipt",
            }),
            ...parcels.map(({ externalKey, quantity }) =>
              expect.objectContaining({
                itemId: source.itemId,
                delta: -quantity,
                reservedDelta: -quantity,
                externalKey: expect.stringContaining(
                  `delivery:${externalKey}:`,
                ),
              }),
            ),
            expect.objectContaining({
              id: transfer.movementIds[0],
              itemId: source.itemId,
              delta: -2,
            }),
            expect.objectContaining({
              id: transfer.movementIds[1],
              itemId: target.itemId,
              delta: 2,
            }),
            expect.objectContaining({
              id: closed.lines.find(({ itemId }) => itemId === target.itemId)
                ?.movementId,
              delta: -1,
            }),
          ]),
        );
        expect(
          await tx.logisticsReturnDispositionLine.findFirst({
            where: {
              dispositionId: disposition.id,
              receiptId: returnReceipt.id,
            },
          }),
        ).toMatchObject({
          quantity: 1,
          decision: "restock",
          returnCaseId: returned.id,
        });
        expect(
          await tx.financeShipment.findUniqueOrThrow({
            where: { id: returned.shipmentId },
          }),
        ).toMatchObject({
          deliveryId: origin.deliveryId,
          originShipmentId: origin.id,
          labelFileId: expect.any(String),
        });
      });
      expect(await get(articlePath)).toMatchObject({
        projectPhysicalOnHand: 4,
        inTransit: 0,
        positions: expect.arrayContaining([
          expect.objectContaining({
            id: source.itemId,
            locationId: source.id,
            onHand: 3,
            available: 3,
          }),
          expect.objectContaining({
            id: target.itemId,
            locationId: target.id,
            onHand: 1,
            available: 1,
          }),
        ]),
      });
    }, 60_000);
  },
);
