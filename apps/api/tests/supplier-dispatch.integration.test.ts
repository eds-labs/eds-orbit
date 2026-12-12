import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { logisticsPartnerHistoryDetailView } from "../../../packages/schemas/src/logistics-partner-history.ts";
import { ids } from "../../../packages/module-contracts/src/domain-values.ts";
import {
  grantCustomerObject,
  inviteCustomer,
} from "../src/modules/customer-portal/service.ts";
import {
  createSupplierDispatch,
  recordSupplierTracking,
  setShippingCarrierForTests,
} from "../src/modules/logistics/contract.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const initialAt = "2026-03-06T14:00:00.000Z";
const parcelAddress = "Synthetic recipient address excluded from Logistics";
const carrier = {
  id: "fixture-carrier",
  idempotentBooking: true as const,
  lookup: vi.fn(async () => ({ status: "absent" as const })),
  book: vi.fn(async () => {
    throw new Error("Carrier booking must not run");
  }),
  track: vi.fn(async () => []),
};

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP02 native supplier dispatch", () => {
  let fixture: Awaited<ReturnType<typeof shippingFixture>>;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let evidence: Parameters<typeof createSupplierDispatch>[2];
  let shipmentId: string;
  let partnerId: string;
  const cookies = new Map<string, string>();

  const call = (
    who: string,
    method: "GET" | "POST",
    url: string,
    payload?: object,
  ) =>
    app.inject({
      method,
      url,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: cookies.get(who)!,
      },
      ...(payload === undefined ? {} : { payload }),
    });
  const shipping = () => `/api/projects/${fixture.projectId}/finance/shipping`;
  const portal = () => `/api/customer-portal/${fixture.projectId}`;

  beforeAll(async () => {
    for (const [name, value] of Object.entries({
      ORBIT_FINANCE: "true",
      ORBIT_CUSTOMER_PORTAL: "true",
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_FILES: "true",
      FILES_BACKEND: "database",
      FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(name, value);
    app = await buildServer();
    fixture = await shippingFixture();
    setShippingCarrierForTests(carrier);
    for (const who of ["owner", "customerA", "customerB"]) {
      const account = fixture.people[who]!;
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${60 + cookies.size}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email: account.email, password: account.password },
      });
      expect(response.statusCode).toBe(200);
      const values = response.headers["set-cookie"];
      cookies.set(
        who,
        (Array.isArray(values) ? values : [values])
          .map((value) => value!.split(";")[0])
          .join("; "),
      );
    }

    evidence = await fixture.run(async (tx, scope) => {
      const companyId = fixture.companies.customerA!.id;
      const company = await tx.crmCompany.findUniqueOrThrow({
        where: { id: companyId },
      });
      partnerId = company.counterpartyId!;
      const destination = { kind: "delivery", country: "DE" };
      const offer = await tx.financeSaleOffer.create({
        data: {
          ...ids(scope),
          companyId,
          externalKey: "supplier-dispatch-offer",
          revision: 1,
          snapshot: { destination, address: parcelAddress },
        },
      });
      const order = await tx.financeSaleOrder.create({
        data: {
          ...ids(scope),
          offerId: offer.id,
          externalKey: "supplier-dispatch-order",
          directFulfillment: true,
          destination,
          status: "closed",
        },
      });
      const { articleId } = await tx.financeStockItem.findUniqueOrThrow({
        where: { id: fixture.itemId },
        select: { articleId: true },
      });
      const line = await tx.financeSaleLine.create({
        data: {
          ...ids(scope),
          orderId: order.id,
          articleId,
          position: 0,
          quantity: 2,
          delivered: 2,
          unitNet: "1",
          taxBasisPoints: 1900,
          description: "Synthetic supplier-dispatched item",
        },
      });
      const lines = [{ lineId: line.id, quantity: line.quantity.toNumber() }];
      const delivery = await tx.financeDelivery.create({
        data: {
          ...ids(scope),
          orderId: order.id,
          externalKey: "supplier-dispatch-delivery",
          directFulfillment: true,
          deliveredOn: new Date(initialAt),
          destination,
          requestHash: "synthetic-direct-delivery",
          lines,
        },
      });
      return {
        deliveryId: delivery.id,
        companyId,
        lines,
        requestId: randomUUID(),
        carrier: carrier.id,
        service: "Synthetic supplier parcel",
        trackingNumber: "SUPPLIER-TRACK-1",
        occurredAt: initialAt,
        country: "DE",
      };
    });
    const dispatch = () =>
      fixture.run((tx, s) => createSupplierDispatch(tx, s, evidence));
    const [first, retry] = await Promise.all([dispatch(), dispatch()]);
    expect(retry).toEqual(first);
    shipmentId = first.shipmentId;
  }, 60000);

  afterAll(async () => {
    setShippingCarrierForTests(null);
    await app?.close();
    if (fixture)
      await authDb.workspace.delete({ where: { id: fixture.workspaceId } });
    vi.unstubAllEnvs();
  });

  it("persists one supplier shipment and initial tracking event for concurrent retries", async () => {
    await fixture.run(async (tx) => {
      expect(await tx.financeShipment.count()).toBe(1);
      expect(
        await tx.financeShipment.findUniqueOrThrow({
          where: { id: shipmentId },
        }),
      ).toMatchObject({
        deliveryId: evidence.deliveryId,
        companyId: evidence.companyId,
        status: "in_transit",
        bookingState: "supplier_dispatched",
        trackingNumber: evidence.trackingNumber,
        carrier: carrier.id,
        service: evidence.service,
        parcel: { recipient: { country: "DE" } },
        labelFileId: null,
        bookingId: null,
        costMinor: null,
        leaseToken: null,
      });
      expect(
        await tx.financeTrackingEvent.findMany({ where: { shipmentId } }),
      ).toMatchObject([
        {
          externalKey: "supplier-dispatch",
          state: "in_transit",
          occurredAt: new Date(initialAt),
          notified: true,
        },
      ]);
      expect(await tx.financeStockMovement.count()).toBe(1);
    });
    await expect(
      fixture.run((tx, s) =>
        createSupplierDispatch(tx, s, {
          ...evidence,
          trackingNumber: "CHANGED-TRACKING",
        }),
      ),
    ).rejects.toMatchObject({ code: "RETRY_CONFLICT" });
  });

  it("keeps the native Logistics view and excludes the provider and warehouse flows", async () => {
    const overview = await call("owner", "GET", shipping());
    expect(overview.statusCode, overview.body).toBe(200);
    expect(overview.json().shipments).toMatchObject([
      {
        id: shipmentId,
        bookingState: "supplier_dispatched",
        carrierReady: false,
        trackingNumber: evidence.trackingNumber,
      },
    ]);
    expect(overview.json().deliveries).toEqual([]);
    expect(overview.body).not.toContain(parcelAddress);

    const parcel = `${shipping()}/${shipmentId}`;
    for (const operation of ["book", "tracking", "reconcile"])
      expect(
        (await call("owner", "POST", `${parcel}/${operation}`)).statusCode,
      ).toBe(409);
    expect((await call("owner", "GET", `${parcel}/label`)).statusCode).toBe(
      404,
    );
    expect((await call("owner", "GET", `${parcel}/operation`)).statusCode).toBe(
      409,
    );
    expect(
      (
        await call("owner", "POST", `${parcel}/returns`, {
          externalKey: "warehouse-return",
          reason: "Synthetic",
          customerMessage: "Synthetic",
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await call("owner", "POST", shipping(), {
          externalKey: "warehouse-shipment",
          carrier: carrier.id,
          service: evidence.service,
          deliveryId: evidence.deliveryId,
          lines: evidence.lines,
          parcel: fixture.parcel,
        })
      ).statusCode,
    ).toBe(409);

    expect(carrier.lookup).not.toHaveBeenCalled();
    expect(carrier.book).not.toHaveBeenCalled();
    expect(carrier.track).not.toHaveBeenCalled();
    await fixture.run(async (tx) => {
      expect(await tx.financeShipment.count()).toBe(1);
      expect(await tx.financeReturnCase.count()).toBe(0);
    });
  });

  it("requires Logistics write for manual tracking and advances once without regressing", async () => {
    const delivered = {
      externalKey: "supplier-delivered",
      state: "delivered",
      occurredAt: "2026-03-06T17:00:00.000Z",
    } as const;
    const track = () =>
      fixture.run((tx, s) =>
        recordSupplierTracking(tx, s, shipmentId, delivered),
      );
    await expect(
      fixture.run(
        (tx, s) => recordSupplierTracking(tx, s, shipmentId, delivered),
        "viewer",
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      fixture.run(
        (tx, s) => recordSupplierTracking(tx, s, shipmentId, delivered),
        "owner",
        fixture.otherProjectId,
      ),
    ).rejects.toMatchObject({ status: 404 });
    const [first, retry] = await Promise.all([track(), track()]);
    expect(first.notified).toBe(true);
    expect(retry).toEqual(first);
    await expect(
      fixture.run((tx, s) =>
        recordSupplierTracking(tx, s, shipmentId, {
          ...delivered,
          state: "out_for_delivery",
        }),
      ),
    ).rejects.toMatchObject({ code: "RETRY_CONFLICT" });
    await expect(
      fixture.run((tx, s) =>
        recordSupplierTracking(tx, s, shipmentId, {
          ...delivered,
          externalKey: "supplier-late-event",
          state: "in_transit",
        }),
      ),
    ).resolves.toMatchObject({ notified: false });
    await expect(
      fixture.run((tx, s) =>
        recordSupplierTracking(tx, s, shipmentId, {
          ...delivered,
          externalKey: "supplier-label",
          state: "label_created",
        }),
      ),
    ).rejects.toMatchObject({ code: "SUPPLIER_TRACKING_STATE_INVALID" });

    const historyPath = `${shipping()}/partners/${partnerId}/history/${shipmentId}?kind=shipment`;
    const history = await call("owner", "GET", historyPath);
    expect(history.statusCode, history.body).toBe(200);
    expect(history.headers["cache-control"]).toBe("private, no-store");
    expect(history.body).not.toContain(parcelAddress);
    expect(
      logisticsPartnerHistoryDetailView.parse(history.json()),
    ).toMatchObject({
      record: {
        id: shipmentId,
        bookingState: "supplier_dispatched",
        state: "delivered",
      },
      tracking: expect.arrayContaining([
        expect.objectContaining({ id: first.id, state: "delivered" }),
      ]),
    });
    await fixture.run(async (tx) => {
      expect(
        await tx.financeTrackingEvent.count({ where: { shipmentId } }),
      ).toBe(3);
      expect(
        await tx.financeTrackingEvent.count({
          where: { shipmentId, notified: true },
        }),
      ).toBe(2);
    });
  });

  it("shows supplier tracking only for the exact customer portal grant", async () => {
    const members = new Map<string, string>();
    for (const who of ["customerA", "customerB"]) {
      const invite = await fixture.run((tx, s) =>
        inviteCustomer(tx, s, {
          contactId: fixture.companies[who]!.contactId,
          expiresAt: new Date(Date.now() + 86400000).toISOString(),
        }),
      );
      members.set(who, invite.id);
      const response = await call(who, "POST", `${portal()}/redeem`, {
        token: invite.href.split("invite=")[1]!,
      });
      expect(response.statusCode, response.body).toBe(200);
    }
    const grant = (who: string) =>
      fixture.run((tx, s) =>
        grantCustomerObject(tx, s, {
          memberId: members.get(who)!,
          kind: "shipment",
          objectId: shipmentId,
        }),
      );
    await expect(grant("customerB")).rejects.toMatchObject({ status: 404 });
    const allowed = await grant("customerA");
    const path = `${portal()}/objects/${allowed.id}`;
    expect((await call("customerB", "GET", path)).statusCode).toBe(404);
    const tracked = await call("customerA", "GET", path);
    expect(tracked.statusCode, tracked.body).toBe(200);
    expect(tracked.body).toContain(evidence.trackingNumber);
    expect(tracked.body).toContain("in_transit");
    expect(tracked.body).not.toContain(parcelAddress);
    expect(tracked.body).not.toContain("providerReference");
  });
});
