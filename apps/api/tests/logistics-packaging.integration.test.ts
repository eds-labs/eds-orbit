import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import type {
  Packaging,
  ShipmentPackagingDetails,
} from "../../../packages/schemas/src/logistics-packaging.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import { createArticle } from "../src/modules/inventory/articles.ts";
import { moveStock } from "../src/modules/inventory/contract.ts";
import * as sales from "../src/modules/sales/service.ts";
import { createShipment } from "../src/modules/logistics/service.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP04.08b packaging shipment",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let f: Awaited<ReturnType<typeof shippingFixture>>;
    const cookies = new Map<string, string>();
    let requestNo = 0;
    const catalog = "/packaging";
    const call = (
      who: string,
      method: "GET" | "POST" | "PATCH",
      path: string,
      payload?: object,
      project = f.projectId,
    ) =>
      app.inject({
        method,
        url: path.startsWith("/api/")
          ? path
          : `/api/projects/${project}/finance/shipping${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(who) || "",
          [CLIENT_IP_HEADER]: `198.18.39.${++requestNo}`,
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

    it("selects compatible material for exact shipments, redacts costs, and books physical consumption and recovery once", async () => {
      const order = await f.replayShopMessage();
      const lineId = order.lines[0]!.id;
      const {
        materialItemId,
        materialArticleId,
        untrackedArticleId,
        articleId,
        shipments,
      } = await f.run(async (tx, scope) => {
        const material = await createArticle(tx, scope, {
          sku: "AP04-08B-CARTON",
          name: "Synthetic carton stock",
          baseUnitCode: "piece",
          location: "Test warehouse",
          activate: true,
          master: { articleType: "packaging", stockMode: "tracked" },
        });
        const materialItemId = material.positions[0]!.id;
        const untrackedArticle = await createArticle(tx, scope, {
          sku: "AP04-08B-UNTRACKED",
          name: "Synthetic nonstock packaging material",
          baseUnitCode: "piece",
          activate: true,
          master: { articleType: "packaging", stockMode: "none" },
        });
        await moveStock(tx, scope, materialItemId, {
          kind: "receipt",
          externalKey: randomUUID(),
          reason: "Synthetic receipt",
          delta: 10,
        });
        const { articleId } = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: f.itemId },
        });
        const delivery = await sales.deliver(tx, scope, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-29",
          lines: [{ lineId, quantity: 2 }],
        });
        const shipments = await Promise.all(
          [0, 1].map(() =>
            createShipment(tx, scope, {
              externalKey: randomUUID(),
              deliveryId: delivery.id,
              service: "test-parcel",
              carrier: "fixture",
              parcel: f.parcel,
              lines: [{ lineId, quantity: 1 }],
            }),
          ),
        );
        return {
          materialItemId,
          materialArticleId: material.id,
          untrackedArticleId: untrackedArticle.id,
          articleId,
          shipments,
        };
      });
      const first = `/${shipments[0]!.id}/packaging`;
      const second = `/${shipments[1]!.id}/packaging`;
      const fields = {
        name: "Synthetic tracked carton",
        type: "carton",
        innerLengthMm: 150,
        innerWidthMm: 80,
        innerHeightMm: 30,
        outerLengthMm: 160,
        outerWidthMm: 90,
        outerHeightMm: 40,
        tareGrams: 50,
        maxPayloadGrams: 450,
        costAmount: "1.25",
        costCurrency: "EUR",
        trackMaterial: true,
        materialArticleId,
        compatibleServices: ["test-parcel"],
      };
      expect(
        (
          await call("owner", "POST", catalog, {
            ...fields,
            code: "BAD-DIM",
            innerLengthMm: 170,
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await call("editor", "POST", catalog, {
            ...fields,
            code: "FORBIDDEN",
          })
        ).statusCode,
      ).toBe(403);
      const tracked = await result<Packaging>(
        call("owner", "POST", catalog, { ...fields, code: "TRACKED" }),
      );
      expect(
        await result(
          call("owner", "POST", catalog, { ...fields, code: "TRACKED" }),
        ),
      ).toEqual(tracked);
      const untracked = await result<Packaging>(
        call("owner", "POST", catalog, {
          ...fields,
          code: "UNTRACKED",
          name: "Synthetic untracked",
          materialArticleId: untrackedArticleId,
          trackMaterial: false,
        }),
      );
      const insufficient = await result<Packaging>(
        call("owner", "POST", catalog, {
          ...fields,
          code: "TOO-LIGHT",
          maxPayloadGrams: 449,
        }),
      );
      const incompatible = await result<Packaging>(
        call("owner", "POST", catalog, {
          ...fields,
          code: "WRONG-SERVICE",
          compatibleServices: ["different"],
        }),
      );
      const oversize = await result<Packaging>(
        call("owner", "POST", catalog, {
          ...fields,
          code: "TOO-LARGE",
          outerLengthMm: 201,
        }),
      );
      expect(await result(call("editor", "GET", catalog))).toMatchObject({
        canManage: false,
        items: expect.arrayContaining([
          expect.objectContaining({
            id: tracked.id,
            costAmount: null,
            costCurrency: null,
          }),
        ]),
      });
      expect((await call("viewer", "GET", catalog)).statusCode).toBe(403);
      expect(
        (
          await result<{ items: Packaging[] }>(
            call("owner", "GET", catalog, undefined, f.otherProjectId),
          )
        ).items,
      ).toEqual([]);

      const select = (record: Packaging, manualReviewConfirmed = false) => ({
        requestKey: randomUUID(),
        packagingId: record.id,
        version: record.version,
        manualReviewConfirmed,
      });
      expect(await result(call("owner", "GET", first))).toMatchObject({
        recommendation: {
          status: "manual_review",
          reason: "PACKAGING_CONTENTS_UNKNOWN",
          packagingId: null,
        },
      });
      expect(
        (await call("owner", "POST", first, select(tracked))).json(),
      ).toMatchObject({
        error: { code: "PACKAGING_MANUAL_REVIEW_REQUIRED" },
      });

      await f.run((tx, scope) =>
        tx.inventoryArticleLogistics.create({
          data: {
            id: randomUUID(),
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            articleId,
            updatedBy: scope.userId,
            lengthMm: 190,
            widthMm: 70,
            heightMm: 20,
            netWeightGrams: 340,
            shippingWeightGrams: 440,
          },
        }),
      );
      expect(await result(call("owner", "GET", first))).toMatchObject({
        recommendation: {
          status: "manual_review",
          reason: "PACKAGING_NO_MATCH",
          packagingId: null,
        },
      });
      await f.run((tx) =>
        tx.inventoryArticleLogistics.updateMany({
          where: { articleId },
          data: { lengthMm: 130 },
        }),
      );
      for (const [record, error] of [
        [insufficient, "PACKAGING_PAYLOAD_INVALID"],
        [incompatible, "PACKAGING_SERVICE_INCOMPATIBLE"],
        [oversize, "PACKAGING_PARCEL_TOO_SMALL"],
      ] as const) {
        expect(
          (await call("owner", "POST", first, select(record))).json(),
        ).toMatchObject({ error: { code: error } });
      }
      const preference = `${catalog}/preferences/${articleId}`;
      expect(
        await result(
          call("owner", "PATCH", preference, {
            unitCode: "piece",
            packagingId: tracked.id,
          }),
        ),
      ).toEqual({
        items: [{ unitCode: "piece", packagingId: tracked.id }],
      });
      expect(await result(call("owner", "GET", first))).toMatchObject({
        recommendation: { status: "recommended", packagingId: tracked.id },
      });

      const selection = select(tracked);
      const balance = () =>
        f.run(
          async (tx) =>
            (
              await tx.financeStockItem.findUniqueOrThrow({
                where: { id: materialItemId },
              })
            ).onHand,
        );
      const saved = await result<ShipmentPackagingDetails>(
        call("owner", "POST", first, selection),
      );
      expect(saved).toMatchObject({
        selection: {
          packagingId: tracked.id,
          snapshot: {
            packaging: { costAmount: "1.25" },
            parcel: { weightGrams: 500, lengthMm: 200 },
          },
        },
        materialPositions: [
          expect.objectContaining({ itemId: materialItemId, available: 10 }),
        ],
      });
      expect(await balance()).toBe(10);
      await result(
        call("owner", "PATCH", `${catalog}/${tracked.id}`, {
          ...fields,
          active: false,
          version: tracked.version,
          tareGrams: 80,
          costAmount: "1.50",
        }),
      );
      expect(await result(call("owner", "POST", first, selection))).toEqual(
        saved,
      );
      expect(await result(call("editor", "GET", first))).toMatchObject({
        selection: {
          snapshot: {
            packaging: { name: fields.name, tareGrams: 50, costAmount: null },
          },
        },
      });

      const confirmation = {
        requestKey: randomUUID(),
        confirmed: true,
        materialItemId,
      };
      const [confirmed, replay] = await Promise.all([
        result<ShipmentPackagingDetails>(
          call("owner", "POST", first + "/confirm", confirmation),
        ),
        result<ShipmentPackagingDetails>(
          call("owner", "POST", first + "/confirm", confirmation),
        ),
      ]);
      expect(confirmed).toEqual(replay);
      expect(confirmed.selection?.consumptionMovementId).toBeTruthy();
      expect(await balance()).toBe(9);
      const undo = {
        requestKey: randomUUID(),
        physicallyReturned: true,
        reason: "Synthetic physical material recovery",
      };
      expect(
        (await call("editor", "POST", first + "/undo", undo)).statusCode,
      ).toBe(403);
      expect(
        (
          await call("owner", "POST", first + "/undo", {
            ...undo,
            physicallyReturned: false,
          })
        ).statusCode,
      ).toBe(400);
      const restored = await result<ShipmentPackagingDetails>(
        call("owner", "POST", first + "/undo", undo),
      );
      expect(restored.selection?.returnMovementId).toBeTruthy();
      expect(
        await result(call("owner", "POST", first + "/undo", undo)),
      ).toEqual(restored);
      expect(await balance()).toBe(10);
      const refusedBooking = await call(
        "owner",
        "POST",
        `/${shipments[0]!.id}/book`,
      );
      expect(refusedBooking.statusCode).toBe(409);
      expect(refusedBooking.json()).toMatchObject({
        error: { code: "PACKAGING_MATERIAL_ALREADY_RETURNED" },
      });

      await f.run((tx) =>
        tx.inventoryArticleLogistics.updateMany({
          where: { articleId },
          data: { widthMm: null },
        }),
      );
      const manual = await result<ShipmentPackagingDetails>(
        call("owner", "POST", second, select(untracked, true)),
      );
      expect(manual.selection?.snapshot.manualReview).toBe(true);
      const unpacked = await result<ShipmentPackagingDetails>(
        call("owner", "POST", second + "/confirm", {
          requestKey: randomUUID(),
          confirmed: true,
        }),
      );
      expect(unpacked.selection?.confirmedAt).toBeTruthy();
      expect(unpacked.selection?.consumptionMovementId).toBeNull();
      expect(await balance()).toBe(10);
      expect(
        await result(
          call("owner", "PATCH", preference, {
            unitCode: "piece",
            packagingId: null,
          }),
        ),
      ).toEqual({ items: [] });
    }, 30_000);

    it("resolves one exact AP01 pallet unit and excludes carton masters even when dimensions fit", async () => {
      const fixture = await f.run(async (tx, scope) => {
        const { articleId } = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: f.itemId },
        });
        const tenant = {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
        };
        for (const code of ["carton", "pallet"]) {
          await tx.inventoryUnit.upsert({
            where: { projectId_code: { projectId: scope.projectId, code } },
            create: { ...tenant, code, label: code, dimension: "package" },
            update: {},
          });
        }
        await tx.inventoryArticleUnit.createMany({
          data: [
            {
              ...tenant,
              articleId,
              unitCode: "carton",
              roles: ["packaging"],
              numerator: "1",
              denominator: "1",
            },
            {
              ...tenant,
              articleId,
              unitCode: "pallet",
              roles: ["packaging"],
              numerator: "2",
              denominator: "1",
            },
          ],
        });
        const profile = {
          packages: [
            {
              unitCode: "carton",
              level: "carton",
              containsUnitCode: null,
              lengthMm: 40,
              widthMm: 30,
              heightMm: 10,
              shippingWeightGrams: 100,
            },
            {
              unitCode: "pallet",
              level: "pallet",
              containsUnitCode: "carton",
              lengthMm: 100,
              widthMm: 50,
              heightMm: 20,
              shippingWeightGrams: 300,
            },
          ],
        };
        const logistics = await tx.inventoryArticleLogistics.findFirst({
          where: { ...tenant, articleId },
        });
        if (logistics) {
          await tx.inventoryArticleLogistics.update({
            where: { id: logistics.id },
            data: profile,
          });
        } else {
          await tx.inventoryArticleLogistics.create({
            data: {
              id: randomUUID(),
              ...tenant,
              articleId,
              updatedBy: scope.userId,
              ...profile,
            },
          });
        }
        const offer = await sales.createOffer(tx, scope, {
          ...f.offerInput,
          externalKey: randomUUID(),
        });
        await sales.acceptOffer(tx, scope, offer.id);
        const order = await sales.createOrder(tx, scope, offer.id);
        const lineId = order.lines[0]!.id;
        await sales.reserve(tx, scope, order.id, {
          externalKey: randomUUID(),
          lines: [{ lineId, quantity: 2 }],
        });
        const delivery = await sales.deliver(tx, scope, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-29",
          lines: [{ lineId, quantity: 2 }],
        });
        return createShipment(tx, scope, {
          externalKey: randomUUID(),
          deliveryId: delivery.id,
          service: "test-parcel",
          carrier: "fixture",
          parcel: f.parcel,
          lines: [{ lineId, quantity: 2 }],
        });
      });
      const master = {
        name: "Synthetic carrier packaging",
        innerLengthMm: 125,
        innerWidthMm: 60,
        innerHeightMm: 25,
        outerLengthMm: 130,
        outerWidthMm: 65,
        outerHeightMm: 30,
        tareGrams: 50,
        maxPayloadGrams: 450,
        costAmount: null,
        costCurrency: null,
        trackMaterial: false,
        materialArticleId: null,
        compatibleServices: [],
      };
      const carton = await result<Packaging>(
        call("owner", "POST", catalog, {
          ...master,
          code: "PALLET-TEST-CARTON",
          type: "carton",
        }),
      );
      const pallet = await result<Packaging>(
        call("owner", "POST", catalog, {
          ...master,
          code: "PALLET-TEST-PALLET",
          type: "pallet",
        }),
      );
      const path = `/${fixture.id}/packaging`;
      expect(await result(call("owner", "GET", path))).toMatchObject({
        recommendation: { status: "recommended", packagingId: pallet.id },
      });
      expect(
        (
          await call("owner", "POST", path, {
            requestKey: randomUUID(),
            packagingId: carton.id,
            version: carton.version,
            manualReviewConfirmed: false,
          })
        ).json(),
      ).toMatchObject({ error: { code: "PACKAGING_CONTENTS_DO_NOT_FIT" } });
    }, 30_000);
  },
);
