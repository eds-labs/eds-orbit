import { logisticsOperationSummary } from "../../../packages/schemas/src/erp-operation-summary.ts";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import {
  authDb,
  closeDatabase,
  db,
  scoped,
} from "../../../packages/db/src/index.ts";
import { setObjectStoreForTests } from "../src/platform/files/files.ts";
import { buildServer } from "../src/server.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import {
  shippingFixture,
  FixtureCarrier,
} from "./fixtures/customer-shipping.ts";
import { setShippingCarrierForTests } from "../src/modules/finance/shipping/carrier.ts";
import * as sales from "../src/modules/finance/sales/service.ts";
import * as ship from "../src/modules/finance/shipping/service.ts";
import { readSalesReturnReferences } from "../src/modules/logistics/contract.ts";
import {
  approveReturnReplacement,
  previewReturnReplacement,
  readReturnReplacementContext,
} from "../src/modules/logistics/return-replacements.ts";
import { recordReturnDisposition } from "../src/modules/logistics/return-inspection.ts";
import {
  readInvoiceDraftContext,
  readInvoiceDraftGroups,
} from "../src/modules/sales/invoice-drafts.ts";
import { readSalesRecord } from "../src/modules/sales/record.ts";
import { readInventoryPlanningSales } from "../src/modules/sales/contract.ts";
import * as portal from "../src/modules/finance/shipping/portal.ts";
import {
  createClientDocument,
  appendVersion,
  releaseVersion,
} from "../src/modules/finance/client-records.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "EOP37 shipping/customer acceptance",
  () => {
    let f: Awaited<ReturnType<typeof shippingFixture>>,
      app: Awaited<ReturnType<typeof buildServer>>;
    let carrier: FixtureCarrier,
      order: Awaited<ReturnType<typeof sales.createOrder>>,
      packageId: string,
      returnId: string;
    const cookies: Record<string, string> = {},
      members: Record<string, string> = {},
      grants: Record<string, string> = {};
    const folder = mkdtempSync(join(tmpdir(), "orbit-eop37-")),
      ledger = join(folder, "carrier.json");
    const call = (
      who: string,
      method: "GET" | "POST",
      path: string,
      payload?: object,
    ) =>
      app.inject({
        method,
        url: path,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies[who] ?? "",
          [CLIENT_IP_HEADER]: `198.18.${randomBytes(1)[0]}.${(randomBytes(1)[0]! % 254) + 1}`,
        },
        ...(payload === undefined ? {} : { payload }),
      });
    const base = () => `/api/projects/${f.projectId}/finance`;
    const customer = (id?: string) =>
      `/api/customer-portal/${f.projectId}${id ? `/objects/${id}` : ""}`;
    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_FINANCE: "true",
        ORBIT_CUSTOMER_PORTAL: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FILES: "true",
        FILES_BACKEND: "database",
        FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      f = await shippingFixture();
      carrier = new FixtureCarrier(ledger);
      setShippingCarrierForTests(carrier);
      for (const [who, p] of Object.entries(f.people)) {
        const r = await call("", "POST", "/api/auth/sign-in/email", {
          email: p.email,
          password: p.password,
        });
        expect(r.statusCode, r.body).toBe(200);
        const c = r.headers["set-cookie"];
        cookies[who] = (Array.isArray(c) ? c : [c])
          .map((v) => v!.split(";")[0])
          .join("; ");
      }
    }, 60000);
    afterAll(async () => {
      setShippingCarrierForTests(null);
      await app?.close();
      if (f) await authDb.workspace.delete({ where: { id: f.workspaceId } });
      await closeDatabase();
      rmSync(folder, { recursive: true, force: true });
    });
    it("replays the same synthetic shop message twice through #22: one order and one reservation", async () => {
      const pair = await Promise.all([
        f.replayShopMessage(),
        f.replayShopMessage(),
      ]);
      order = pair[0]!;
      expect(pair[1]!.id).toBe(order.id);
      await f.run(async (tx) => {
        expect(await tx.financeSaleOrder.count()).toBe(1);
        expect(
          await tx.financeStockMovement.count({
            where: { kind: "reservation" },
          }),
        ).toBe(1);
        expect(
          (
            await tx.financeStockItem.findUniqueOrThrow({
              where: { id: f.itemId },
            })
          ).reserved,
        ).toBe(2);
      });
    });
    it("loses the response after booking, survives adapter restart and reconciles to exactly one label", async () => {
      const delivery = await f.run((tx, s) =>
        sales.deliver(tx, s, order.id, {
          externalKey: "delivery-1",
          deliveredOn: "2026-11-29",
          lines: [{ lineId: order.lines[0]!.id, quantity: 1 }],
        }),
      );
      const input = {
        externalKey: "package-1",
        deliveryId: delivery.id,
        carrier: carrier.id,
        service: "test-parcel",
        parcel: f.parcel,
        lines: [{ lineId: order.lines[0]!.id, quantity: 1 }],
      };
      const row = await f.run((tx, s) => ship.createShipment(tx, s, input));
      packageId = row.id;
      expect(
        (await f.run((tx, s) => ship.createShipment(tx, s, input))).id,
      ).toBe(row.id);
      await expect(
        f.run((tx, s) =>
          ship.createShipment(tx, s, { ...input, externalKey: "overpack" }),
        ),
      ).rejects.toThrow("SHIPMENT_QUANTITY_EXCEEDED");
      carrier.loseNextResponse = true;
      expect((await ship.bookShipment(f.scope(), row.id)).bookingState).toBe(
        "uncertain",
      );
      expect(Object.keys(carrier.data().records)).toHaveLength(1);
      expect(carrier.data().attempts).toBe(1);
      carrier = new FixtureCarrier(ledger);
      carrier.unknownLookup = true;
      setShippingCarrierForTests(carrier);
      expect((await ship.bookShipment(f.scope(), row.id)).bookingState).toBe(
        "uncertain",
      );
      expect(carrier.data().attempts).toBe(1);
      const oldLogistics = process.env.ORBIT_LOGISTICS;
      try {
        process.env.ORBIT_LOGISTICS = "false";
        expect(
          (await call("owner", "POST", `${base()}/shipping/${row.id}/book`))
            .statusCode,
        ).toBe(404);
        const uncertain = await call(
          "owner",
          "POST",
          `${base()}/shipping/${row.id}/reconcile`,
        );
        expect(uncertain.statusCode, uncertain.body).toBe(409);
        expect(carrier.data().attempts).toBe(1);
        carrier.unknownLookup = false;
        const recovered = await call(
          "owner",
          "POST",
          `${base()}/shipping/${row.id}/reconcile`,
        );
        expect(recovered.statusCode, recovered.body).toBe(200);
        expect(recovered.json()).toMatchObject({
          bookingState: "booked",
          costMinor: 499,
          currency: "EUR",
        });
        expect(carrier.data().attempts).toBe(1);
      } finally {
        if (oldLogistics === undefined) delete process.env.ORBIT_LOGISTICS;
        else process.env.ORBIT_LOGISTICS = oldLogistics;
      }
      carrier.unknownLookup = false;
      await Promise.all([
        ship.bookShipment(f.scope(), row.id),
        ship.bookShipment(f.scope(), row.id),
        ship.bookShipment(f.scope(), row.id),
      ]);
      await f.run(async (tx, s) => {
        const r = await ship.shipment(tx, s, row.id);
        expect(r.bookingState).toBe("booked");
        expect(r.trackingNumber).toBe("TEST-1");
        expect(r).toMatchObject({
          costMinor: 499,
          currency: "EUR",
          bookingId: Object.values(carrier.data().records)[0]!.bookingId,
        });
        expect(await tx.file.count()).toBe(1);
        expect(await tx.fileBlob.count()).toBe(1);
        expect(await tx.financeSaleOrder.count()).toBe(1);
        expect(
          await tx.financeStockMovement.count({
            where: { kind: "reservation" },
          }),
        ).toBe(1);
      });
      for (const [path, data] of [
        [`${base()}/shipping`, input],
        [`${base()}/shipping/${row.id}/book`, undefined],
        [`${base()}/shipping/${row.id}/reconcile`, undefined],
      ] as const) {
        const response = await call("editor", "POST", path, data);
        expect(response.statusCode, response.body).toBe(200);
        expect(response.json()).toMatchObject({
          id: row.id,
          bookingState: "booked",
          costMinor: null,
          currency: null,
        });
      }
      expect(carrier.data().attempts).toBe(1);
      expect(
        (await call("owner", "GET", `${base()}/shipping/${row.id}/label`))
          .statusCode,
      ).toBe(200);
      expect((await f.replayShopMessage()).id).toBe(order.id);
    });
    it("tracks delivery once, rejects stale regression, creates a second parcel and an origin-linked return", async () => {
      const tracked = await call("editor", "POST", `${base()}/shipping/${packageId}/tracking`);
      expect(tracked.statusCode, tracked.body).toBe(200);
      expect(tracked.json()).toMatchObject({
        id: packageId,
        costMinor: null,
        currency: null,
      });
      await ship.syncTracking(f.scope(), packageId);
      await f.run(async (tx, s) => {
        expect((await ship.shipment(tx, s, packageId)).status).toBe(
          "delivered",
        );
        expect(
          await tx.financeTrackingEvent.count({
            where: { notified: true, shipmentId: packageId },
          }),
        ).toBe(2);
        expect(
          await tx.financeTrackingEvent.count({
            where: { shipmentId: packageId },
          }),
        ).toBe(4);
        const d = await sales.deliver(tx, s, order.id, {
          externalKey: "delivery-2",
          deliveredOn: "2026-11-29",
          lines: [{ lineId: order.lines[0]!.id, quantity: 1 }],
        });
        const p = await ship.createShipment(tx, s, {
          externalKey: "package-2",
          deliveryId: d.id,
          carrier: carrier.id,
          service: "test-parcel",
          parcel: f.parcel,
          lines: [{ lineId: order.lines[0]!.id, quantity: 1 }],
        });
        expect(p.id).not.toBe(packageId);
        const r = await ship.createReturn(tx, s, packageId, {
          externalKey: "return-1",
          reason: "INTERNAL diagnostic note",
          customerMessage: "Return approved",
        });
        returnId = r.id;
        expect(
          (
            await ship.createReturn(tx, s, packageId, {
              externalKey: "return-1",
              reason: "INTERNAL diagnostic note",
              customerMessage: "Return approved",
            })
          ).id,
        ).toBe(r.id);
      });
      const overview = await f.run(ship.shippingOverview);
      for (const p of overview.shipments.filter((p) => p.id !== packageId))
        await ship.bookShipment(f.scope(), p.id);
      expect(
        new Set(
          Object.values(carrier.data().records).map((r) => r.trackingNumber),
        ).size,
      ).toBe(3);
      const ret = overview.returns[0]!;
      expect(ret.originShipmentId).toBe(packageId);
      expect(
        overview.shipments.find((p) => p.id === ret.shipmentId)!
          .originShipmentId,
      ).toBe(packageId);
      const { articleId } = await f.run((tx) =>
        tx.financeStockItem.findUniqueOrThrow({ where: { id: f.itemId } }),
      );
      await f.run((tx) =>
        tx.inventoryArticle.update({
          where: { id: articleId },
          data: { lifecycle: "inactive" },
        }),
      );
      try {
        await expect(
          f.run((tx, s) =>
            sales.moveStock(tx, s, f.itemId, {
              externalKey: randomUUID(),
              kind: "return",
              delta: 1,
              reason: "Unlinked return",
            }),
          ),
        ).rejects.toMatchObject({ code: "ARTICLE_NOT_OPERATIONAL" });
        await Promise.all([
          f.run((tx, s) => ship.receiveReturn(tx, s, returnId)),
          f.run((tx, s) => ship.receiveReturn(tx, s, returnId)),
        ]);
      } finally {
        await f.run((tx) =>
          tx.inventoryArticle.update({
            where: { id: articleId },
            data: { lifecycle: "active" },
          }),
        );
      }
      await f.run(async (tx) =>
        expect(
          await tx.financeStockMovement.count({
            where: { kind: "return_inspection_receipt" },
          }),
        ).toBe(1),
      );
      const legacyDetail = await call(
        "owner",
        "GET",
        base() + "/returns/" + returnId,
      );
      expect(legacyDetail.statusCode, legacyDetail.body).toBe(200);
      expect(legacyDetail.json()).toMatchObject({
        mode: "legacy",
        state: "received",
        lines: [
          {
            lineId: order.lines[0]!.id,
            requestedQuantity: 1,
            receivedQuantity: 1,
          },
        ],
      });
      expect(legacyDetail.json().inspection).toMatchObject({
        lines: [
          {
            lineId: order.lines[0]!.id,
            quantity: 1,
            decidedQuantity: 0,
            availableQuantity: 1,
          },
        ],
      });

      const secondOutbound = overview.shipments.find(
        (shipment) => shipment.id !== packageId && !shipment.originShipmentId,
      )!;
      const historical = await f.run(async (tx, scope) => {
        const ret = await ship.createReturn(tx, scope, secondOutbound.id, {
          externalKey: "legacy-restock-history",
          reason: "Historical full return",
          customerMessage: "Synthetic history",
        });
        const lineId = order.lines[0]!.id;
        await sales.moveStock(tx, scope, f.itemId, {
          externalKey: `return:${ret.id}:${lineId}`,
          kind: "return",
          delta: 1,
          reason: ret.id,
        });
        await tx.financeReturnCase.update({
          where: { id: ret.id },
          data: {
            state: "received",
            receivedAt: new Date("2026-11-30T12:15:00Z"),
          },
        });
        return ret;
      });
      const historicalStats = () =>
        f.run(async (tx) => ({
          item: await tx.financeStockItem.findUniqueOrThrow({
            where: { id: f.itemId },
          }),
          movements: await tx.financeStockMovement.count(),
        }));
      const previousHistory = await historicalStats();
      const historicalPath = base() + "/returns/" + historical.id;
      const historicalReplay = await call(
        "owner",
        "POST",
        historicalPath + "/receive",
      );
      expect(historicalReplay.statusCode, historicalReplay.body).toBe(200);
      expect(historicalReplay.json().receivedAt).toBe(
        "2026-11-30T12:15:00.000Z",
      );
      const historicalDetail = await call("owner", "GET", historicalPath);
      expect(historicalDetail.statusCode, historicalDetail.body).toBe(200);
      expect(historicalDetail.json()).toMatchObject({
        state: "received",
        mode: "legacy",
        receipts: [],
        inspection: { lines: [], dispositions: [] },
      });
      expect(await historicalStats()).toEqual(previousHistory);

      const legacyContext = await call(
        "owner",
        "GET",
        base() + "/shipping/" + packageId + "/returns",
      );
      expect(legacyContext.statusCode, legacyContext.body).toBe(200);
      expect(legacyContext.json()).toMatchObject({
        lines: [
          { shippedQuantity: 1, claimedQuantity: 1, availableQuantity: 0 },
        ],
      });
    });
    it("invites two external companies without internal memberships and releases exact document/offer versions", async () => {
      for (const who of ["customerA", "customerB"]) {
        const invited = await f.run((tx, s) =>
          portal.inviteCustomer(tx, s, {
            contactId: f.companies[who]!.contactId,
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
          }),
        );
        members[who] = invited.id;
        const token = invited.href.split("invite=")[1]!;
        expect(
          (await call("outsider", "POST", customer() + "/redeem", { token }))
            .statusCode,
        ).toBe(404);
        expect(
          (await call(who, "POST", customer() + "/redeem", { token }))
            .statusCode,
        ).toBe(200);
        expect(
          (await call(who, "POST", customer() + "/redeem", { token }))
            .statusCode,
        ).toBe(404);
        const doc = await f.run((tx, s) =>
          createClientDocument(tx, s, {
            companyId: f.companies[who]!.id,
            title: `Released for ${who}`,
          }),
        );
        await appendVersion(f.scope(), doc.id, {
          bytes: Buffer.from(`Only ${who} version one`),
          mime: "text/plain",
          name: "one.txt",
        });
        await appendVersion(f.scope(), doc.id, {
          bytes: Buffer.from(`UNRELEASED ${who} version two`),
          mime: "text/plain",
          name: "two.txt",
        });
        await f.run(async (tx, s) => {
          await releaseVersion(tx, s, doc.id, 1, { released: true });
          const version = await tx.clientDocumentVersion.findFirstOrThrow({
            where: { documentId: doc.id, number: 1 },
          });
          grants[who] = (
            await portal.grantCustomerObject(tx, s, {
              memberId: invited.id,
              kind: "document",
              objectId: version.id,
            })
          ).id;
        });
      }
      grants.shipment = (
        await f.run((tx, s) =>
          portal.grantCustomerObject(tx, s, {
            memberId: members.customerA,
            kind: "shipment",
            objectId: packageId,
          }),
        )
      ).id;
      grants.return = (
        await f.run((tx, s) =>
          portal.grantCustomerObject(tx, s, {
            memberId: members.customerA,
            kind: "return",
            objectId: returnId,
          }),
        )
      ).id;
      await expect(
        f.run((tx, s) =>
          portal.grantCustomerObject(tx, s, {
            memberId: members.customerB,
            kind: "shipment",
            objectId: packageId,
          }),
        ),
      ).rejects.toThrow("NOT_FOUND");
      const input = {
        ...f.offerInput,
        externalKey: "customer-decision",
        snapshot: {
          ...f.offerInput.snapshot,
          lines: [{ ...f.offerInput.snapshot.lines[0]!, quantity: 1 }],
        },
      };
      const first = await f.run((tx, s) => sales.createOffer(tx, s, input));
      const second = await f.run((tx, s) =>
        sales.createOffer(tx, s, {
          ...input,
          revision: 2,
          snapshot: {
            ...input.snapshot,
            lines: [
              {
                ...input.snapshot.lines[0]!,
                priceSource: "manual",
                discountBasisPoints: 4000,
              },
            ],
          },
        }),
      );
      for (const [key, offer] of [
        ["oldOffer", first],
        ["offer", second],
      ] as const)
        grants[key] = (
          await f.run((tx, s) =>
            portal.grantCustomerObject(tx, s, {
              memberId: members.customerA,
              kind: "offer",
              objectId: offer.id,
              canDecide: true,
            }),
          )
        ).id;
      const legacyView = await call(
        "customerA",
        "GET",
        customer(grants.oldOffer),
      );
      expect(legacyView.statusCode, legacyView.body).toBe(200);
      expect(legacyView.json()).toMatchObject({
        version: 1,
        current: false,
        lines: [{ unitNet: "20.00" }],
      });
      const discountedView = await call(
        "customerA",
        "GET",
        customer(grants.offer),
      );
      expect(discountedView.statusCode, discountedView.body).toBe(200);
      expect(discountedView.json()).toMatchObject({
        version: 2,
        current: true,
        lines: [{ unitNet: "12.00", taxBasisPoints: 1900 }],
      });
      expect(discountedView.json().lines[0]).not.toHaveProperty(
        "effectiveUnitNet",
      );
      expect(discountedView.json().lines[0]).not.toHaveProperty("priceSource");
      expect(
        (
          await call(
            "customerA",
            "POST",
            customer(grants.oldOffer) + "/accept",
            {},
          )
        ).statusCode,
      ).toBe(409);
      const { articleId } = await f.run((tx) =>
        tx.financeStockItem.findUniqueOrThrow({ where: { id: f.itemId } }),
      );
      await f.run((tx) =>
        tx.inventoryArticle.update({
          where: { id: articleId },
          data: { salesEnabled: false },
        }),
      );
      try {
        const denied = await call(
          "customerA",
          "POST",
          customer(grants.offer) + "/accept",
          {},
        );
        expect(denied.statusCode).toBe(409);
        expect(denied.json()).toMatchObject({
          error: { code: "ARTICLE_SALE_DISABLED" },
        });
      } finally {
        await f.run((tx) =>
          tx.inventoryArticle.update({
            where: { id: articleId },
            data: { salesEnabled: true },
          }),
        );
      }
      const responses = await Promise.all([
        call("customerA", "POST", customer(grants.offer) + "/accept", {}),
        call("customerA", "POST", customer(grants.offer) + "/accept", {}),
      ]);
      expect(responses.map((r) => r.statusCode)).toEqual([200, 200]);
      expect(responses[0]!.json().acceptedAt).toBe(
        responses[1]!.json().acceptedAt,
      );
      for (const response of responses) {
        expect(response.json()).toMatchObject({
          lines: [{ unitNet: "12.00" }],
        });
      }
      await f.run(async (tx) => {
        const row = await tx.financeSaleOffer.findUniqueOrThrow({
          where: { id: second.id },
        });
        expect(row.acceptedBy).toBe(f.people.customerA!.id);
      });
    });
    it("enforces company/project isolation, no-store files, per-object revocation and member revocation with the same cookie", async () => {
      for (const who of ["customerA", "customerB"]) {
        const other = who === "customerA" ? "customerB" : "customerA";
        const r = await call(who, "GET", customer());
        expect(r.statusCode, r.body).toBe(200);
        expect(r.body).not.toContain(`Released for ${other}`);
        expect(r.body).not.toContain("INTERNAL");
        expect(r.body).not.toContain("UNRELEASED");
        expect(
          (await call(who, "GET", customer(grants[other]) + "/file"))
            .statusCode,
        ).toBe(404);
        expect((await call(who, "GET", base() + "/sales")).statusCode).toBe(
          404,
        );
        expect(
          (
            await call(
              who,
              "GET",
              `/api/customer-portal/${f.otherProjectId}/objects/${grants[who]}/file`,
            )
          ).statusCode,
        ).toBe(404);
      }
      const link = customer(grants.customerA) + "/file",
        before = await call("customerA", "GET", link);
      expect(before.body).toBe("Only customerA version one");
      expect(before.headers["cache-control"]).toContain("no-store");
      expect((await call("outsider", "GET", link)).statusCode).toBe(404);
      expect((await call("", "GET", link)).statusCode).toBe(401);
      await f.run((tx, s) => portal.revokeGrant(tx, s, grants.customerA!));
      expect((await call("customerA", "GET", link)).statusCode).toBe(404);
      expect(
        (await call("customerA", "GET", customer()))
          .json()
          .items.map((i: { id: string }) => i.id),
      ).not.toContain(grants.customerA);
      expect(
        (await call("customerA", "GET", customer(grants.shipment))).statusCode,
      ).toBe(200);
      await f.run((tx, s) => portal.revokeMember(tx, s, members.customerA!));
      expect(
        (await call("customerA", "GET", customer(grants.shipment))).statusCode,
      ).toBe(404);
      expect((await call("customerA", "GET", customer())).statusCode).toBe(404);
      expect(
        (await call("customerB", "GET", customer(grants.customerB) + "/file"))
          .statusCode,
      ).toBe(200);
    });
    it("creates a customer account only through an active invitation without internal memberships", async () => {
      const email = `${randomUUID()}@example.invalid`,
        password = randomBytes(24).toString("base64url");
      const contact = await f.run((tx, s) =>
        tx.crmContact.create({
          data: {
            ...sales.ids(s),
            companyId: f.companies.customerB!.id,
            name: "Synthetic new contact",
            email,
          },
        }),
      );
      const invitation = await f.run((tx, s) =>
        portal.inviteCustomer(tx, s, {
          contactId: contact.id,
          expiresAt: new Date(Date.now() + 86400000).toISOString(),
        }),
      );
      const body = {
        token: invitation.href.split("invite=")[1]!,
        email,
        password,
        name: "Synthetic new customer",
      };
      expect(
        (
          await call("", "POST", customer() + "/register", {
            ...body,
            token: randomBytes(32).toString("base64url"),
          })
        ).statusCode,
      ).toBe(404);
      expect(await authDb.user.findUnique({ where: { email } })).toBeNull();
      process.env.ORBIT_CUSTOMER_PORTAL = "false";
      expect(
        (await call("", "POST", customer() + "/register", body)).statusCode,
      ).toBe(404);
      process.env.ORBIT_CUSTOMER_PORTAL = "true";
      const r = await call("", "POST", customer() + "/register", body);
      expect(r.statusCode, r.body).toBe(200);
      expect(r.headers["set-cookie"]).toBeTruthy();
      const user = await authDb.user.findUniqueOrThrow({ where: { email } });
      expect(
        await authDb.projectMember.count({ where: { userId: user.id } }),
      ).toBe(0);
      expect(
        await authDb.workspaceMember.count({ where: { userId: user.id } }),
      ).toBe(0);
      expect(
        (await call("", "POST", customer() + "/register", body)).statusCode,
      ).toBe(404);
      await f.run(async (tx) =>
        expect(
          (
            await tx.customerPortalMember.findUniqueOrThrow({
              where: { id: invitation.id },
            })
          ).userId,
        ).toBe(user.id),
      );
    });
    it("refuses revoked/expired invitations and database rebinding across companies or workspaces", async () => {
      const rawToken = randomBytes(32).toString("base64url");
      await f.run(async (tx, s) => {
        await tx.customerPortalMember.create({
          data: {
            ...sales.ids(s),
            companyId: f.companies.customerB!.id,
            contactId: f.companies.customerB!.contactId,
            email: f.people.customerB!.email,
            tokenHash: createHash("sha256").update(rawToken).digest("hex"),
            expiresAt: new Date(Date.now() - 1000),
            createdBy: s.userId,
          },
        });
      });
      expect(
        (
          await call("customerB", "POST", customer() + "/redeem", {
            token: rawToken,
          })
        ).statusCode,
      ).toBe(404);
      const invite = await f.run((tx, s) =>
        portal.inviteCustomer(tx, s, {
          contactId: f.companies.customerB!.contactId,
          expiresAt: new Date(Date.now() + 86400000).toISOString(),
        }),
      );
      await f.run((tx, s) => portal.revokeMember(tx, s, invite.id));
      expect(
        (
          await call("customerB", "POST", customer() + "/redeem", {
            token: invite.href.split("invite=")[1]!,
          })
        ).statusCode,
      ).toBe(404);
      await expect(
        f.run((tx) =>
          tx.customerPortalGrant.update({
            where: { id: grants.customerB! },
            data: { memberId: members.customerA! },
          }),
        ),
      ).rejects.toThrow();
      const ws = await authDb.workspace.create({
        data: { name: "EOP37 foreign tenant" },
      });
      try {
        const project = await authDb.project.create({
          data: { workspaceId: ws.id, name: "Foreign tenant" },
        });
        await scoped(ws.id, project.id, async (tx) => {
          for (const count of [
            await tx.financeShipment.count(),
            await tx.financeReturnCase.count(),
            await tx.financeTrackingEvent.count(),
            await tx.customerPortalMember.count(),
            await tx.customerPortalGrant.count(),
          ])
            expect(count).toBe(0);
        });
        expect(
          (
            await call(
              "customerB",
              "GET",
              `/api/customer-portal/${project.id}/objects/${grants.customerB}/file`,
            )
          ).statusCode,
        ).toBe(404);
      } finally {
        await authDb.workspace.delete({ where: { id: ws.id } });
      }
    });
    it("blocks a download when its release is revoked during storage IO", async () => {
      const doc = await f.run((tx, s) =>
        createClientDocument(tx, s, {
          companyId: f.companies.customerB!.id,
          title: "Slow download",
        }),
      );
      await appendVersion(f.scope(), doc.id, {
        bytes: Buffer.from("MUST NOT LEAVE AFTER REVOCATION"),
        mime: "text/plain",
        name: "slow.txt",
      });
      const grant = await f.run(async (tx, s) => {
        await releaseVersion(tx, s, doc.id, 1, { released: true });
        const v = await tx.clientDocumentVersion.findFirstOrThrow({
          where: { documentId: doc.id, number: 1 },
        });
        return portal.grantCustomerObject(tx, s, {
          memberId: members.customerB,
          kind: "document",
          objectId: v.id,
        });
      });
      let readStarted!: () => void, releaseRead!: () => void;
      const started = new Promise<void>((r) => {
          readStarted = r;
        }),
        released = new Promise<void>((r) => {
          releaseRead = r;
        });
      setObjectStoreForTests({
        put: async () => {},
        delete: async () => {},
        get: async (key) => {
          readStarted();
          await released;
          return f.run(
            async (tx) =>
              new Uint8Array(
                (await tx.fileBlob.findUniqueOrThrow({ where: { key } })).data,
              ),
          );
        },
      });
      try {
        const response = call("customerB", "GET", customer(grant.id) + "/file");
        await started;
        await f.run((tx, s) => portal.revokeGrant(tx, s, grant.id));
        releaseRead();
        const r = await response;
        expect(r.statusCode).toBe(404);
        expect(r.body).not.toContain("MUST NOT LEAVE");
      } finally {
        releaseRead();
        setObjectStoreForTests(null);
      }
    });
    it("retains Logistics history with Sales disabled and denies new Sales-linked shipments", async () => {
      const previous = process.env.ORBIT_SALES;
      process.env.ORBIT_SALES = "false";
      try {
        const history = await f.run(ship.shippingOverview);
        expect(history.shipments.some((row) => row.id === packageId)).toBe(
          true,
        );
        expect(history.deliveries).toEqual([]);
        const row = history.shipments.find((row) => row.id === packageId)!;
        await expect(
          f.run((tx, s) =>
            ship.createShipment(tx, s, {
              externalKey: randomUUID(),
              deliveryId: row.deliveryId,
              carrier: carrier.id,
              service: "test-parcel",
              parcel: f.parcel,
              lines: [{ lineId: order.lines[0]!.id, quantity: 1 }],
            }),
          ),
        ).rejects.toMatchObject({ status: 404 });
      } finally {
        if (previous === undefined) delete process.env.ORBIT_SALES;
        else process.env.ORBIT_SALES = previous;
      }
    });
    it("removes a released portal object when its source module is disabled and restores it on reactivation", async () => {
      const previous = process.env.ORBIT_CRM;
      const url = customer(grants.customerB) + "/file";
      expect((await call("customerB", "GET", url)).statusCode).toBe(200);
      process.env.ORBIT_CRM = "false";
      try {
        expect((await call("customerB", "GET", url)).statusCode).toBe(404);
        const overview = await call("customerB", "GET", customer());
        expect(overview.statusCode).toBe(200);
        expect(
          overview.json().items.map((item: { id: string }) => item.id),
        ).not.toContain(grants.customerB);
      } finally {
        if (previous === undefined) delete process.env.ORBIT_CRM;
        else process.env.ORBIT_CRM = previous;
      }
      expect((await call("customerB", "GET", url)).statusCode).toBe(200);
    });
    it("fails closed for disabled modules, permissions, source withdrawal and tenant-scoped database access", async () => {
      for (const who of ["viewer", "customerB", "outsider", ""])
        expect(
          (await call(who, "GET", base() + "/shipping")).statusCode,
        ).toBeGreaterThanOrEqual(400);
      expect(
        (
          await call(
            "editor",
            "POST",
            base() + "/customer-access/invitations",
            {
              contactId: f.companies.customerB!.contactId,
              expiresAt: new Date(Date.now() + 86400000).toISOString(),
            },
          )
        ).statusCode,
      ).toBe(403);
      await f.run(async (tx, s) => {
        const g = await tx.customerPortalGrant.findUniqueOrThrow({
          where: { id: grants.customerB! },
        });
        const v = await tx.clientDocumentVersion.findUniqueOrThrow({
          where: { id: g.documentVersionId! },
        });
        await releaseVersion(tx, s, v.documentId, v.number, {
          released: false,
        });
      });
      expect(
        (await call("customerB", "GET", customer(grants.customerB) + "/file"))
          .statusCode,
      ).toBe(404);
      process.env.ORBIT_CUSTOMER_PORTAL = "false";
      expect((await call("customerB", "GET", customer())).statusCode).toBe(404);
      process.env.ORBIT_CUSTOMER_PORTAL = "true";
      await f.run(async (tx) => {
        await tx.projectModule.updateMany({
          where: { moduleId: "finance" },
          data: { enabled: false },
        });
      });
      expect((await call("customerB", "GET", customer())).statusCode).toBe(404);
      await f.run(async (tx) => {
        await tx.projectModule.updateMany({
          where: { moduleId: "finance" },
          data: { enabled: true },
        });
      });
      await f.run(
        async (tx) => {
          expect(await tx.financeShipment.count()).toBe(0);
          expect(await tx.customerPortalGrant.count()).toBe(0);
          await expect(
            tx.customerPortalGrant.create({
              data: {
                ...sales.ids(f.scope("owner", f.otherProjectId)),
                memberId: members.customerB!,
                shipmentId: packageId,
                createdBy: f.people.owner!.id,
              },
            }),
          ).rejects.toThrow();
        },
        "owner",
        f.otherProjectId,
      );
      expect(await db.financeShipment.count()).toBe(0);
    });
    it("ships and returns exactly the physical base units of a carton delivery", async () => {
      const prepared = await f.run(async (tx, s) => {
        const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
        const item = await sales.createStockItem(tx, s, {
          sku: "AP08-SHIP-CARTON",
          variant: "Standard",
          location: "Test warehouse",
          unit: "piece",
        });
        const { articleId } = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: item.id },
        });
        const unit = await tx.inventoryUnit.upsert({
          where: { projectId_code: { projectId: s.projectId, code: "carton" } },
          create: {
            ...tenant,
            code: "carton",
            label: "Carton",
            dimension: "package",
          },
          update: {},
        });
        await tx.inventoryArticleUnit.create({
          data: {
            ...tenant,
            articleId,
            unitCode: unit.code,
            roles: ["sale"],
            numerator: "10",
            denominator: "1",
          },
        });
        await sales.moveStock(tx, s, item.id, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 15,
          reason: "Synthetic carton delivery",
        });
        const offer = await sales.createOffer(tx, s, {
          companyId: f.companies.customerA!.id,
          externalKey: randomUUID(),
          revision: 1,
          snapshot: {
            businessType: "B2B",
            currency: "EUR",
            recipient: {
              name: "Synthetic carton buyer",
              address: "2 Test Road",
              country: "US",
            },
            lines: [
              {
                itemId: item.id,
                quantity: "1.5",
                unitCode: "carton",
                unitNet: "100",
                taxBasisPoints: 1900,
                description: "Carton",
              },
            ],
          },
        });
        await sales.acceptOffer(tx, s, offer.id);
        const order = await sales.createOrder(tx, s, offer.id);
        const lineId = order.lines[0]!.id;
        await sales.reserve(tx, s, order.id, {
          externalKey: randomUUID(),
          lines: [{ lineId, quantity: "1.5" }],
        });
        const delivery = await sales.deliver(tx, s, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-30",
          lines: [{ lineId, quantity: "1.5" }],
        });
        return {
          itemId: item.id,
          orderId: order.id,
          lineId,
          deliveryId: delivery.id,
        };
      });
      const { itemId, orderId, lineId, deliveryId } = prepared;
      const input = {
        externalKey: randomUUID(),
        deliveryId,
        carrier: carrier.id,
        service: "test-parcel",
        parcel: f.parcel,
        lines: [{ lineId, quantity: 15 }],
      };
      await expect(
        f.run((tx, s) =>
          ship.createShipment(tx, s, {
            ...input,
            lines: [{ lineId, quantity: 16 }],
          }),
        ),
      ).rejects.toMatchObject({ code: "SHIPMENT_QUANTITY_EXCEEDED" });
      const shipment = await f.run((tx, s) =>
        ship.createShipment(tx, s, input),
      );
      expect(shipment.lines).toEqual([{ lineId, quantity: 15 }]);
      expect(
        (await ship.bookShipment(f.scope(), shipment.id)).bookingState,
      ).toBe("booked");
      const returned = await f.run((tx, s) =>
        ship.createReturn(tx, s, shipment.id, {
          externalKey: randomUUID(),
          reason: "Synthetic carton return",
          customerMessage: "Synthetic return approved",
        }),
      );
      const partial = await call(
        "owner",
        "POST",
        base() + "/returns/" + returned.id + "/receipts",
        {
          requestId: randomUUID(),
          confirmed: true,
          lines: [{ lineId, quantity: 5 }],
        },
      );
      expect(partial.statusCode, partial.body).toBe(200);
      expect(partial.json().lines).toEqual([{ lineId, quantity: 5 }]);
      const oldUiConfirmation = await call(
        "owner",
        "POST",
        base() + "/returns/" + returned.id + "/receive",
        { confirmed: true },
      );
      expect(oldUiConfirmation.statusCode, oldUiConfirmation.body).toBe(200);
      await f.run(async (tx, s) => {
        await ship.receiveReturn(tx, s, returned.id);
        expect(
          await tx.financeStockItem.findUniqueOrThrow({
            where: { id: itemId },
          }),
        ).toMatchObject({ onHand: 0, reserved: 0, inspectionOnHand: 15 });
        const outcome = await sales.orderView(tx, s, orderId);
        expect(outcome.lines[0]).toMatchObject({
          delivered: "1.5",
          outstanding: 0,
        });
      });

      await f.run(async (tx, s) => {
        await recordReturnDisposition(tx, s, returned.id, {
          requestId: randomUUID(),
          confirmed: true,
          lines: [
            {
              receiptId: partial.json().id,
              lineId,
              quantity: 1,
              result: "defective",
              decision: "keep_blocked",
              reason: "One damaged piece was inspected",
            },
          ],
        });
        const context = await readReturnReplacementContext(tx, s, returned.id);
        const claim = {
          dispositionLineId: context.eligible[0]!.dispositionLineId,
          quantity: 1,
          resolution: "replacement_only",
          reason: "Replace one damaged piece from the carton",
        };
        const preview = await previewReturnReplacement(
          tx,
          s,
          returned.id,
          claim,
        );
        const request = {
          ...claim,
          requestId: randomUUID(),
          approvalHash: preview.approvalHash,
          confirmed: true,
        };
        const approval = await approveReturnReplacement(
          tx,
          s,
          returned.id,
          request,
        );
        expect(approval).toMatchObject({
          originalOrderId: orderId,
          originalOrderLineId: lineId,
          originalDeliveryId: deliveryId,
          quantity: 1,
          unitCode: "piece",
        });
        expect(
          await approveReturnReplacement(tx, s, returned.id, request),
        ).toEqual(approval);
        const replacement = await sales.orderView(
          tx,
          s,
          approval.replacementOrderId,
        );
        expect(replacement).toMatchObject({
          noChargeReplacement: true,
          lines: [
            {
              id: approval.replacementOrderLineId,
              quantity: 1,
              unitNet: "0.00",
              taxBasisPoints: 0,
              unitSnapshot: {
                unitCode: "piece",
                baseUnitCode: "piece",
                numerator: "1",
                baseQuantity: 1,
              },
            },
          ],
        });
        const projected = await readSalesRecord(
          tx,
          s,
          "order",
          approval.replacementOrderId,
        );
        expect(projected).toMatchObject({
          noChargeReplacement: true,
          orderChangeAvailable: false,
          replacements: [
            {
              id: approval.id,
              fulfillment: { shortageQuantity: 1, openQuantity: 1 },
            },
          ],
        });

        await sales.moveStock(tx, s, itemId, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 1,
          reason: "Synthetic replenishment for the replacement",
        });
        await sales.reserve(tx, s, approval.replacementOrderId, {
          externalKey: randomUUID(),
          lines: [{ lineId: approval.replacementOrderLineId, quantity: 1 }],
        });
        const replacementDelivery = await sales.deliver(
          tx,
          s,
          approval.replacementOrderId,
          {
            externalKey: randomUUID(),
            deliveredOn: "2026-12-12",
            lines: [{ lineId: approval.replacementOrderLineId, quantity: 1 }],
          },
        );
        await expect(
          readInvoiceDraftContext(tx, s, replacementDelivery.id),
        ).rejects.toMatchObject({
          code: "SALES_REPLACEMENT_NOT_INVOICEABLE",
        });
        const grouped = await readInvoiceDraftGroups(tx, s, {
          deliveryIds: [deliveryId, replacementDelivery.id],
        });
        expect(grouped.unavailable).toContainEqual({
          deliveryId: replacementDelivery.id,
          reason: "unavailable",
        });
        expect(
          grouped.groups.flatMap(({ deliveryIds }) => deliveryIds),
        ).not.toContain(replacementDelivery.id);
        expect(await readSalesRecord(tx, s, "order", orderId)).toMatchObject({
          replacements: [
            {
              id: approval.id,
              fulfillment: {
                openQuantity: 0,
                deliveredQuantity: 1,
                deliveries: [{ id: replacementDelivery.id }],
              },
            },
          ],
        });
        expect(await sales.orderView(tx, s, orderId)).toMatchObject({
          lines: [{ id: lineId, delivered: "1.5", outstanding: 0 }],
          deliveries: [{ id: deliveryId }],
        });
      });
      await expect(
        f.run((tx) =>
          tx.financeSaleLine.update({
            where: { id: lineId },
            data: { unitSnapshot: { numerator: "20" } },
          }),
        ),
      ).rejects.toThrow("SALE_UNIT_SNAPSHOT_IMMUTABLE");
    });
    it("keeps a completed nonstock article out of physical shipment creation", async () => {
      await f.run(async (tx, s) => {
        const article = await tx.inventoryArticle.create({
          data: {
            ...sales.ids(s),
            sku: randomUUID(),
            name: "Synthetic consultation",
            unit: "hour",
            articleType: "service",
            stockMode: "none",
            lifecycle: "active",
            releasedAt: new Date(),
          },
        });
        const offer = await sales.createOffer(tx, s, {
          companyId: f.companies.customerA!.id,
          externalKey: randomUUID(),
          revision: 1,
          snapshot: {
            businessType: "B2B",
            currency: "EUR",
            recipient: {
              name: "Synthetic buyer",
              address: "2 Test Road",
              country: "US",
            },
            lines: [
              {
                articleId: article.id,
                quantity: 1,
                unitNet: "30",
                taxBasisPoints: 0,
                description: "Consultation completed",
              },
            ],
          },
        });
        await sales.acceptOffer(tx, s, offer.id);
        const order = await sales.createOrder(tx, s, offer.id);
        const lines = [{ lineId: order.lines[0]!.id, quantity: 1 }];
        const serviceCompletion = await sales.deliver(tx, s, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-30",
          lines,
        });
        await expect(
          ship.createShipment(tx, s, {
            externalKey: randomUUID(),
            deliveryId: serviceCompletion.id,
            carrier: carrier.id,
            service: "test-parcel",
            parcel: f.parcel,
            lines,
          }),
        ).rejects.toMatchObject({ code: "SHIPMENT_LINE_NOT_PHYSICAL" });
        expect(
          (await ship.shippingOverview(tx, s)).deliveries.some(
            ({ id }) => id === serviceCompletion.id,
          ),
        ).toBe(false);
      });
    });

    it("AP08.27 receives capped partial positions, inspects them and books only the explicit disposition", async () => {
      async function shippingOperations() {
        const response = await call(
          "owner",
          "GET",
          base() + "/shipping/operation-summary",
        );
        expect(response.statusCode, response.body).toBe(200);
        return logisticsOperationSummary.parse(response.json());
      }
      const initialOperations = await shippingOperations();
      const awaitingDispatch = initialOperations.awaitingDispatch + 1;
      const fixtureReference = "ap08-partial-" + randomUUID();
      const outbound = await f.run(async (tx, s) => {
        await sales.moveStock(tx, s, f.itemId, {
          externalKey: fixtureReference + "-stock",
          kind: "receipt",
          delta: 6,
          reason: "Synthetic partial-return fixture stock",
        });
        const offer = await sales.createOffer(tx, s, {
          ...f.offerInput,
          externalKey: fixtureReference + "-offer",
          snapshot: {
            ...f.offerInput.snapshot,
            lines: [{ ...f.offerInput.snapshot.lines[0]!, quantity: 6 }],
          },
        });
        await sales.acceptOffer(tx, s, offer.id);
        const partialOrder = await sales.createOrder(tx, s, offer.id);
        const lineId = partialOrder.lines[0]!.id;
        const lines = [{ lineId, quantity: 6 }];
        await sales.reserve(tx, s, partialOrder.id, {
          externalKey: fixtureReference + "-reserve",
          lines,
        });
        const delivery = await sales.deliver(tx, s, partialOrder.id, {
          externalKey: fixtureReference + "-delivery",
          deliveredOn: new Date().toISOString().slice(0, 10),
          lines,
        });
        const row = await ship.createShipment(tx, s, {
          externalKey: fixtureReference,
          deliveryId: delivery.id,
          carrier: carrier.id,
          service: "test-parcel",
          parcel: f.parcel,
          lines,
        });
        return { row, lineId, deliveryId: delivery.id };
      });
      const { row, lineId, deliveryId } = outbound;
      expect(await shippingOperations()).toEqual({
        ...initialOperations,
        awaitingDispatch,
      });
      expect((await ship.bookShipment(f.scope(), row.id)).bookingState).toBe(
        "booked",
      );
      const carrierCalls = carrier.data().attempts;
      async function effects() {
        return f.run(async (tx) => ({
          item: await tx.financeStockItem.findUniqueOrThrow({
            where: { id: f.itemId },
          }),
          inventory: await tx.financeStockMovement.count(),
          invoices: await tx.financeInvoice.count(),
          payments: await tx.financePayment.count(),
        }));
      }
      const baseline = await effects();
      const root = base();
      const contextPath = root + "/shipping/" + row.id + "/returns";
      const returnsPath = root + "/returns";
      const claim = (suffix: string, quantity: number) => ({
        originShipmentId: row.id,
        externalKey: fixtureReference + suffix,
        reason: "Synthetic partial customer return",
        customerMessage: "Synthetic warehouse instruction",
        lines: [
          {
            lineId,
            quantity,
            reason: "Original partial position",
            handling: "replacement_requested",
          },
        ],
      });
      async function okay(response: ReturnType<typeof call>) {
        const result = await response;
        expect(result.statusCode, result.body).toBe(200);
        return result.json();
      }
      const firstInput = claim("-first", 2);
      const first = await okay(call("owner", "POST", returnsPath, firstInput));
      expect(first).toMatchObject({
        originShipmentId: row.id,
        shipmentReference: fixtureReference,
        state: "requested",
        lines: [
          {
            lineId,
            shippedQuantity: 6,
            requestedQuantity: 2,
            receivedQuantity: 0,
          },
        ],
      });
      const second = await okay(
        call("owner", "POST", returnsPath, claim("-second", 1)),
      );
      expect(second.id).not.toBe(first.id);
      const openReturns = initialOperations.openReturns + 2;
      expect(await shippingOperations()).toEqual({
        ...initialOperations,
        openReturns,
        awaitingDispatch,
      });
      expect(await okay(call("owner", "GET", contextPath))).toMatchObject({
        lines: [
          {
            lineId,
            shippedQuantity: 6,
            claimedQuantity: 3,
            availableQuantity: 3,
          },
        ],
      });
      await f.run(async (tx, s) => {
        const inbound = await tx.financeShipment.findUniqueOrThrow({
          where: { id: first.shipmentId },
        });
        expect(inbound.lines).toEqual([{ lineId, quantity: 2 }]);
        expect(inbound.bookingState).toBe("pending");
        const matching = await readSalesReturnReferences(
          tx,
          s,
          [deliveryId],
          [lineId],
        );
        expect(matching.map(({ id }) => id).sort()).toEqual(
          [first.id, second.id].sort(),
        );
        await expect(
          readSalesReturnReferences(tx, s, [deliveryId], [randomUUID()]),
        ).resolves.toEqual([]);
      });
      const invalid = await call("owner", "POST", returnsPath, {
        ...claim("-foreign-line", 1),
        lines: [{ ...firstInput.lines[0]!, lineId: randomUUID() }],
      });
      expect(invalid.statusCode, invalid.body).toBe(422);
      expect(invalid.json().error.code).toBe("RETURN_LINE_NOT_IN_SHIPMENT");
      const whole = await call("owner", "POST", contextPath, {
        externalKey: fixtureReference + "-legacy",
        reason: "Synthetic whole return attempt",
        customerMessage: "Synthetic instruction",
      });
      expect(whole.statusCode, whole.body).toBe(409);

      const competing = await Promise.all([
        call("owner", "POST", returnsPath, claim("-racing-a", 2)),
        call("owner", "POST", returnsPath, claim("-racing-b", 2)),
      ]);
      expect(competing.map((response) => response.statusCode).sort()).toEqual([
        200, 409,
      ]);
      expect(
        competing.find(({ statusCode }) => statusCode === 409)!.json().error
          .code,
      ).toBe("RETURN_QUANTITY_EXCEEDED");
      expect(await okay(call("owner", "GET", contextPath))).toMatchObject({
        lines: [
          {
            lineId,
            shippedQuantity: 6,
            claimedQuantity: 5,
            availableQuantity: 1,
          },
        ],
      });
      expect(await effects()).toEqual(baseline);

      const detail = returnsPath + "/" + first.id;
      expect(
        (
          await call(
            "owner",
            "GET",
            "/api/projects/" +
              f.otherProjectId +
              "/finance/returns/" +
              first.id,
          )
        ).statusCode,
      ).toBe(404);
      const receiptPath = detail + "/receipts";
      const receiptInput = () => ({
        requestId: randomUUID(),
        confirmed: true,
        lines: [{ lineId, quantity: 1 }],
      });
      const editorId = f.people.editor!.id;
      const inventoryRole = {
        projectId: f.projectId,
        userId: editorId,
        moduleId: "inventory",
      };
      await authDb.projectMemberModuleRole.upsert({
        where: { projectId_userId_moduleId: inventoryRole },
        update: { role: "viewer" },
        create: {
          ...inventoryRole,
          workspaceId: f.workspaceId,
          role: "viewer",
        },
      });
      const firstArrival = receiptInput();
      try {
        expect(await okay(call("editor", "GET", detail))).toMatchObject({
          inspection: { canBook: false },
        });
        expect(
          (await call("editor", "POST", receiptPath, firstArrival)).statusCode,
        ).toBe(403);
        expect(
          (await call("editor", "POST", detail + "/receive")).statusCode,
        ).toBe(403);
      } finally {
        await authDb.projectMemberModuleRole.deleteMany({
          where: inventoryRole,
        });
      }
      const mistakenWhole = await call(
        "owner",
        "POST",
        detail + "/receive",
        firstArrival,
      );
      expect(mistakenWhole.statusCode, mistakenWhole.body).toBe(400);
      expect(await effects()).toEqual(baseline);

      const planningHistory = () => f.run(async (tx, scope) => {
        const stock = await tx.financeStockItem.findUniqueOrThrow({ where: { id: f.itemId } });
        const bin = await tx.inventoryStockLocation.findUniqueOrThrow({ where: { id: stock.stockLocationId! } });
        return readInventoryPlanningSales(tx, scope, {
          articleId: stock.articleId, warehouseId: bin.warehouseId,
          from: new Date("2020-01-01"), until: new Date("2035-01-01"),
        });
      });
      const beforeReturn = await planningHistory();
      const receipt = await okay(
        call("owner", "POST", receiptPath, firstArrival),
      );
      const afterReturn = await planningHistory();
      expect(afterReturn).toMatchObject({
        sold: beforeReturn!.sold,
        returned: beforeReturn!.returned + 1,
      });
      expect(receipt).toMatchObject({
        returnCaseId: first.id,
        lines: [{ lineId, quantity: 1 }],
      });
      expect(await okay(call("owner", "GET", detail))).toMatchObject({
        state: "partially_received",
        lines: [{ lineId, requestedQuantity: 2, receivedQuantity: 1 }],
      });
      expect((await shippingOperations()).openReturns).toBe(openReturns + 1);
      expect(
        await okay(
          call(
            "owner",
            "GET",
            returnsPath + "?state=partially_received&q=" + fixtureReference,
          ),
        ),
      ).toMatchObject({
        total: 1,
        items: [{ id: first.id, state: "partially_received" }],
      });
      const arriving = await Promise.all([
        call("owner", "POST", receiptPath, receiptInput()),
        call("owner", "POST", receiptPath, receiptInput()),
      ]);
      expect(arriving.map((response) => response.statusCode).sort()).toEqual([
        200, 409,
      ]);
      expect(
        arriving.find(({ statusCode }) => statusCode === 409)!.json().error
          .code,
      ).toBe("RETURN_RECEIPT_QUANTITY_EXCEEDED");
      expect(
        await okay(call("owner", "POST", receiptPath, firstArrival)),
      ).toEqual(receipt);
      expect(
        await okay(call("owner", "POST", returnsPath, firstInput)),
      ).toEqual(first);
      const received = await okay(call("owner", "GET", detail));
      expect((await shippingOperations()).openReturns).toBe(openReturns);
      expect(received).toMatchObject({
        state: "received",
        lines: [{ lineId, requestedQuantity: 2, receivedQuantity: 2 }],
        inspection: {
          canBook: true,
          lines: Array(2).fill(
            expect.objectContaining({ quantity: 1, availableQuantity: 1 }),
          ),
          dispositions: [],
        },
      });
      const inspected = await effects();
      expect(inspected).toMatchObject({
        item: {
          onHand: baseline.item.onHand,
          inspectionOnHand: baseline.item.inspectionOnHand + 2,
        },
        inventory: baseline.inventory + 2,
        invoices: baseline.invoices,
        payments: baseline.payments,
      });

      const secondReceipt = received.receipts.find(
        ({ id }: { id: string }) => id !== receipt.id,
      );
      const dispositionPath = detail + "/dispositions";
      const disposition = {
        requestId: randomUUID(),
        confirmed: true,
        lines: [
          {
            receiptId: receipt.id,
            lineId,
            quantity: 1,
            result: "good",
            decision: "restock",
            reason: "Sealed packaging",
          },
          {
            receiptId: secondReceipt.id,
            lineId,
            quantity: 1,
            result: "defective",
            decision: "keep_blocked",
            reason: "Damaged packaging",
          },
        ],
      };
      await authDb.projectMemberModuleRole.upsert({
        where: { projectId_userId_moduleId: inventoryRole },
        update: { role: "viewer" },
        create: {
          ...inventoryRole,
          workspaceId: f.workspaceId,
          role: "viewer",
        },
      });
      try {
        expect(
          (await call("editor", "POST", dispositionPath, disposition))
            .statusCode,
        ).toBe(403);
      } finally {
        await authDb.projectMemberModuleRole.deleteMany({
          where: inventoryRole,
        });
      }
      const defectiveRestock = await call("owner", "POST", dispositionPath, {
        ...disposition,
        lines: [{ ...disposition.lines[1]!, decision: "restock" }],
      });
      expect(defectiveRestock.statusCode, defectiveRestock.body).toBe(400);
      expect(
        (
          await call(
            "owner",
            "POST",
            "/api/projects/" +
              f.otherProjectId +
              "/finance/returns/" +
              first.id +
              "/dispositions",
            disposition,
          )
        ).statusCode,
      ).toBe(404);
      expect(await effects()).toEqual(inspected);
      const competingDisposition = { ...disposition, requestId: randomUUID() };
      const decisions = await Promise.all([
        call("owner", "POST", dispositionPath, disposition),
        call("owner", "POST", dispositionPath, competingDisposition),
      ]);
      expect(decisions.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      const rejected = decisions.find(({ statusCode }) => statusCode === 409)!;
      expect(rejected.json().error.code).toBe(
        "RETURN_DISPOSITION_QUANTITY_EXCEEDED",
      );
      const appliedIndex = decisions.findIndex(
        ({ statusCode }) => statusCode === 200,
      );
      const applied = decisions[appliedIndex]!.json();
      const replay = [disposition, competingDisposition][appliedIndex]!;
      expect(
        await okay(
          call("owner", "POST", dispositionPath, {
            ...replay,
            lines: [...replay.lines].reverse(),
          }),
        ),
      ).toEqual(applied);
      const changed = await call("owner", "POST", dispositionPath, {
        ...replay,
        lines: [{ ...replay.lines[0], reason: "Changed inspection" }],
      });
      expect(changed.statusCode, changed.body).toBe(409);
      expect(changed.json().error.code).toBe("RETRY_CONFLICT");

      const afterDecision = await effects();
      expect(afterDecision).toMatchObject({
        item: {
          onHand: baseline.item.onHand + 1,
          inspectionOnHand: baseline.item.inspectionOnHand + 1,
        },
        inventory: baseline.inventory + 3,
        invoices: baseline.invoices,
        payments: baseline.payments,
      });
      expect(
        afterDecision.item.onHand + afterDecision.item.inspectionOnHand,
      ).toBe(baseline.item.onHand + baseline.item.inspectionOnHand + 2);
      expect(await okay(call("owner", "GET", detail))).toMatchObject({
        inspection: {
          lines: Array(2).fill(
            expect.objectContaining({
              decidedQuantity: 1,
              availableQuantity: 0,
            }),
          ),
          dispositions: [applied],
        },
      });
      const secondPath = returnsPath + "/" + second.id;
      const bodyless = await okay(
        call("owner", "POST", secondPath + "/receive"),
      );
      expect(
        await okay(call("owner", "POST", secondPath + "/receive", {})),
      ).toEqual(bodyless);
      const secondRead = await okay(call("owner", "GET", secondPath));
      expect(secondRead).toMatchObject({
        state: "received",
        inspection: { lines: [{ lineId, quantity: 1, availableQuantity: 1 }] },
      });
      const disposal = {
        requestId: randomUUID(),
        confirmed: true,
        lines: [
          {
            receiptId: secondRead.receipts[0].id,
            lineId,
            quantity: 1,
            result: "defective",
            decision: "dispose",
            reason: "Broken part",
          },
        ],
      };
      const disposalBooked = await okay(
        call("owner", "POST", secondPath + "/dispositions", disposal),
      );
      expect(
        await okay(
          call("owner", "POST", secondPath + "/dispositions", disposal),
        ),
      ).toEqual(disposalBooked);
      const disposed = await effects();
      expect(disposed).toMatchObject({
        item: {
          onHand: afterDecision.item.onHand,
          inspectionOnHand: afterDecision.item.inspectionOnHand,
        },
        inventory: afterDecision.inventory + 2,
        invoices: baseline.invoices,
        payments: baseline.payments,
      });
      expect(carrier.data().attempts).toBe(carrierCalls);
      expect((await call("viewer", "GET", detail)).statusCode).toBe(403);

      await authDb.projectMemberModuleRole.upsert({
        where: {
          projectId_userId_moduleId: {
            projectId: f.projectId,
            userId: editorId,
            moduleId: "sales",
          },
        },
        create: {
          workspaceId: f.workspaceId,
          projectId: f.projectId,
          userId: editorId,
          moduleId: "sales",
          role: "none",
        },
        update: { role: "none" },
      });
      try {
        expect(await okay(call("editor", "GET", contextPath))).toMatchObject({
          lines: [{ lineId, description: lineId, availableQuantity: 1 }],
        });
        const ownerCase = await okay(
          call("editor", "POST", returnsPath, claim("-owner-module", 1)),
        );
        expect(ownerCase.lines[0]).toMatchObject({
          lineId,
          description: lineId,
        });
        expect(
          await okay(
            call(
              "editor",
              "POST",
              returnsPath + "/" + ownerCase.id + "/receipts",
              receiptInput(),
            ),
          ),
        ).toMatchObject({ returnCaseId: ownerCase.id });
      } finally {
        await authDb.projectMemberModuleRole.deleteMany({
          where: {
            projectId: f.projectId,
            userId: editorId,
            moduleId: "sales",
          },
        });
      }
      expect(await okay(call("owner", "GET", contextPath))).toMatchObject({
        lines: [
          {
            lineId,
            shippedQuantity: 6,
            claimedQuantity: 6,
            availableQuantity: 0,
          },
        ],
      });
      expect(await effects()).toMatchObject({
        item: {
          onHand: disposed.item.onHand,
          inspectionOnHand: disposed.item.inspectionOnHand + 1,
        },
        inventory: disposed.inventory + 1,
        invoices: baseline.invoices,
        payments: baseline.payments,
      });
    });
  },
);
