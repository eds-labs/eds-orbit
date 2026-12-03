import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { ids } from "../../../packages/module-contracts/src/domain-values.ts";
import type {
  DirectCandidates,
  DirectFulfillmentSummary,
  DirectPurchasingDetail,
  DirectSalesView,
} from "../../../packages/schemas/src/direct-fulfillment.ts";
import { buildServer } from "../src/server.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
} from "../src/modules/sales/contract.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const address = {
  name: "Synthetic dispatch recipient",
  street: "742 Test Street",
  postalCode: "10115",
  city: "Berlin",
  country: "DE",
};

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP02.4 direct supplier fulfillment", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let fixture: Awaited<ReturnType<typeof shippingFixture>>;
  let supplierId: string;
  let sourceId: string;
  let articleId: string;
  const cookies = new Map<string, string>();
  const root = "/fulfillment/dropshipping";
  function call(
    role: string,
    method: "GET" | "POST" | "PUT",
    path: string,
    payload?: object,
    projectId = fixture.projectId,
  ) {
    return app.inject({
      method,
      url: `/api/projects/${projectId}${path}`,
      remoteAddress: `198.18.${randomBytes(1)[0]}.${randomBytes(1)[0]}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: cookies.get(role) ?? "",
      },
      ...(payload ? { payload } : {}),
    });
  }
  async function okay<T>(request: ReturnType<typeof call>) {
    const result = await request;
    expect(result.statusCode, result.body).toBe(200);
    return result.json<T>();
  }
  async function denied(
    request: ReturnType<typeof call>,
    status: number,
    code: string,
  ) {
    const result = await request;
    expect(result.statusCode, result.body).toBe(status);
    expect(result.json()).toMatchObject({ error: { code } });
  }
  async function order() {
    return fixture.run(async (tx, scope) => {
      const offer = await createOffer(tx, scope, {
        ...fixture.offerInput,
        externalKey: randomUUID(),
        snapshot: {
          ...fixture.offerInput.snapshot,
          destination: { kind: "delivery", country: "DE" },
        },
      });
      await acceptOffer(tx, scope, offer.id);
      return createOrder(tx, scope, offer.id);
    });
  }
  const sales = (id: string) => `${root}/sales/${id}`;
  const purchasing = (id: string) => `${root}/purchasing/${id}`;
  const logistics = (id: string) => `${root}/logistics/${id}`;
  function request(order: { version: number }) {
    return { requestId: randomUUID(), expectedVersion: order.version, address };
  }
  async function submit(
    record: Awaited<ReturnType<typeof order>>,
    role = "editor",
  ) {
    const result = await okay<DirectSalesView>(
      call(role, "POST", sales(record.id), request(record)),
    );
    expect(result.fulfillment).toMatchObject({
      state: "requested",
      country: "DE",
    });
    return result.fulfillment!;
  }
  function selection(
    fulfillment: DirectFulfillmentSummary,
    orderLines: { id: string }[],
  ) {
    return {
      expectedVersion: fulfillment.version,
      supplierId,
      currency: "EUR",
      lines: orderLines.map(({ id }) => ({ lineId: id, sourceId })),
    };
  }
  const dispatch = (expectedVersion: number) => ({
    expectedVersion,
    occurredAt: new Date().toISOString(),
    carrier: "synthetic-carrier",
    service: "Synthetic parcel",
    trackingNumber: "AP02-SUPPLIER-TRACK",
  });

  beforeAll(async () => {
    for (const [name, value] of Object.entries({
      ORBIT_FINANCE: "true",
      ORBIT_SALES: "true",
      ORBIT_INVENTORY: "true",
      ORBIT_LOGISTICS: "true",
      ORBIT_PURCHASING: "true",
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(name, value);
    app = await buildServer();
    fixture = await shippingFixture();
    const grants = defaultEntitlements();
    setEntitlementsResolver((workspaceId) =>
      workspaceId === fixture.workspaceId
        ? {
            ...grants,
            modulesAllowed: new Set([
              ...(grants.modulesAllowed ?? []),
              "purchasing",
            ]),
            license: {
              ...grants.license!,
              modules: { ...grants.license!.modules, purchasing: "active" },
            },
          }
        : grants,
    );
    ({ articleId } = await fixture.run(async (tx, scope) => {
      for (const moduleId of [
        "sales",
        "purchasing",
        "logistics",
        "inventory",
      ]) {
        await tx.projectModule.create({
          data: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            moduleId,
            moduleVersion: "1.0.0",
            enabled: true,
          },
        });
      }
      const item = await tx.financeStockItem.findUniqueOrThrow({
        where: { id: fixture.itemId },
      });
      await tx.inventoryArticle.update({
        where: { id: item.articleId! },
        data: { purchasingEnabled: true },
      });
      return { articleId: item.articleId! };
    }));
    for (const who of ["owner", "editor", "viewer", "outsider"]) {
      const account = fixture.people[who]!;
      const res = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.92.${30 + cookies.size}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email: account.email, password: account.password },
      });
      expect(res.statusCode, res.body).toBe(200);
      const headers = res.headers["set-cookie"];
      cookies.set(
        who,
        (Array.isArray(headers) ? headers : [headers])
          .map((v) => v!.split(";")[0])
          .join("; "),
      );
    }
    const partnerId = await fixture.run(
      async (tx, scope) =>
        (
          await tx.financeCounterparty.create({
            data: {
              ...ids(scope),
              name: "Synthetic direct supplier",
              normalizedName: "synthetic direct supplier",
            },
          })
        ).id,
    );
    ({ id: supplierId } = await okay<{ id: string }>(
      call("owner", "POST", "/purchasing/suppliers", { partnerId }),
    ));
    await okay(
      call("owner", "PUT", `/purchasing/suppliers/${supplierId}/dropshipping`, {
        version: 1,
        enabled: true,
        countries: ["DE"],
      }),
    );
    ({ id: sourceId } = await okay<{ id: string }>(
      call("owner", "POST", `/purchasing/suppliers/${supplierId}/sources`, {
        articleId,
        supplierSku: "DS-0042",
        dropshipping: { enabled: true, countries: [] },
      }),
    ));
    await okay(
      call(
        "owner",
        "POST",
        `/purchasing/suppliers/${supplierId}/sources/${sourceId}/prices`,
        {
          version: 1,
          currency: "EUR",
          net: "7.125001",
          unitCode: "piece",
          validFrom: "2026-01-01",
        },
      ),
    );
    // The Sales editor and Logistics editor deliberately have disjoint module roles.
    await authDb.projectMemberModuleRole.createMany({
      data: [
        {
          userId: fixture.people.editor!.id,
          moduleId: "purchasing",
          role: "none",
        },
        {
          userId: fixture.people.editor!.id,
          moduleId: "logistics",
          role: "none",
        },
        { userId: fixture.people.viewer!.id, moduleId: "sales", role: "none" },
        {
          userId: fixture.people.viewer!.id,
          moduleId: "logistics",
          role: "editor",
        },
      ].map((row) => ({
        ...row,
        workspaceId: fixture.workspaceId,
        projectId: fixture.projectId,
      })),
    });
  });

  afterAll(async () => {
    setEntitlementsResolver();
    await app?.close();
    if (fixture) {
      await authDb.workspace.deleteMany({ where: { id: fixture.workspaceId } });
      await authDb.user.deleteMany({
        where: {
          id: { in: Object.values(fixture.people).map(({ id }) => id) },
        },
      });
    }
    vi.unstubAllEnvs();
  });

  it("completes one linked purchase, delivery and shipment with scoped tracking and no stock posting", async () => {
    const o = await order();
    const body = request(o);
    const submitted = await Promise.all([
      okay<DirectSalesView>(call("editor", "POST", sales(o.id), body)),
      okay<DirectSalesView>(call("editor", "POST", sales(o.id), body)),
    ]);
    expect(submitted[0]).toEqual(submitted[1]);
    const row = submitted[0]!.fulfillment!;
    expect(submitted[0]).not.toHaveProperty("fulfillment.address");
    await denied(
      call("editor", "POST", sales(o.id), {
        ...body,
        address: { ...address, city: "Other city" },
      }),
      409,
      "RETRY_CONFLICT",
    );
    await denied(
      call("editor", "GET", purchasing(row.id)),
      404,
      "MODULE_NOT_AVAILABLE",
    );
    await denied(call("viewer", "GET", purchasing(row.id)), 403, "FORBIDDEN");
    await denied(call("outsider", "GET", purchasing(row.id)), 404, "NOT_FOUND");
    await denied(
      call("viewer", "GET", sales(o.id)),
      404,
      "MODULE_NOT_AVAILABLE",
    );
    const queue = await okay(call("viewer", "GET", root + "/purchasing"));
    expect(JSON.stringify(queue)).not.toContain(address.street);
    const candidates = await okay<DirectCandidates>(
      call("owner", "GET", purchasing(row.id) + "/candidates"),
    );
    expect(candidates.suppliers).toMatchObject([
      {
        supplierId,
        lines: [
          {
            lineId: o.lines[0]!.id,
            sources: [{ sourceId, supplierSku: "DS-0042" }],
          },
        ],
      },
    ]);

    const before = await fixture.run(async (tx) => ({
      movementCount: await tx.financeStockMovement.count(),
      receiptCount: await tx.purchasingReceipt.count(),
      stock: await tx.financeStockItem.findUniqueOrThrow({
        where: { id: fixture.itemId },
      }),
    }));
    const releaseBody = selection(row, o.lines);
    await denied(
      call("viewer", "POST", purchasing(row.id) + "/release", releaseBody),
      403,
      "FORBIDDEN",
    );
    await denied(
      call("owner", "POST", purchasing(row.id) + "/release", {
        ...releaseBody,
        lines: [{ lineId: randomUUID(), sourceId }],
      }),
      409,
      "DIRECT_LINES_MISMATCH",
    );
    const released = await okay<DirectFulfillmentSummary>(
      call("owner", "POST", purchasing(row.id) + "/release", releaseBody),
    );
    expect(released.state).toBe("released");
    expect(
      await okay(
        call("owner", "POST", purchasing(row.id) + "/release", releaseBody),
      ),
    ).toEqual(released);
    const details = await okay<DirectPurchasingDetail>(
      call("owner", "GET", purchasing(row.id)),
    );
    expect(details.released).toMatchObject({
      address,
      quote: {
        currency: "EUR",
        lines: [
          {
            sourceId,
            supplierSku: "DS-0042",
            quantity: 2,
            price: { net: "7.125001" },
          },
        ],
      },
    });
    const logisticsQueue = await okay(
      call("viewer", "GET", root + "/logistics"),
    );
    expect(JSON.stringify(logisticsQueue)).not.toContain(address.street);
    expect(JSON.stringify(logisticsQueue)).not.toContain("7.125001");

    const shipmentInput = dispatch(released.version);
    const [a, b] = await Promise.all([
      okay<DirectFulfillmentSummary>(
        call("viewer", "POST", logistics(row.id) + "/dispatch", shipmentInput),
      ),
      okay<DirectFulfillmentSummary>(
        call("viewer", "POST", logistics(row.id) + "/dispatch", shipmentInput),
      ),
    ]);
    expect(a).toEqual(b);
    expect(a).toMatchObject({
      state: "dispatched",
      tracking: { number: shipmentInput.trackingNumber, state: "in_transit" },
    });
    await denied(
      call("viewer", "POST", logistics(row.id) + "/dispatch", {
        ...shipmentInput,
        trackingNumber: "CHANGED-NUMBER",
      }),
      409,
      "RETRY_CONFLICT",
    );
    const tracking = {
      externalKey: randomUUID(),
      state: "delivered",
      occurredAt: new Date().toISOString(),
    };
    await okay(
      call("viewer", "POST", logistics(row.id) + "/tracking", tracking),
    );
    await okay(
      call("viewer", "POST", logistics(row.id) + "/tracking", tracking),
    );
    const salesView = await okay<DirectSalesView>(
      call("editor", "GET", sales(o.id)),
    );
    expect(salesView.fulfillment?.tracking).toMatchObject({
      state: "delivered",
    });
    expect(JSON.stringify(salesView)).not.toContain(address.street);

    await fixture.run(async (tx) => {
      expect(
        await tx.financeDelivery.findMany({ where: { orderId: o.id } }),
      ).toMatchObject([
        {
          id: a.deliveryId,
          directFulfillment: true,
          lines: [{ lineId: o.lines[0]!.id, quantity: 2 }],
        },
      ]);
      expect(
        await tx.financeShipment.count({
          where: { deliveryId: a.deliveryId! },
        }),
      ).toBe(1);
      expect(
        await tx.financeTrackingEvent.count({
          where: { shipmentId: a.shipmentId! },
        }),
      ).toBe(2);
      expect(
        await tx.financeSaleLine.findMany({ where: { orderId: o.id } }),
      ).toMatchObject([{ delivered: 2, reserved: 0, canceled: 0 }]);
      expect(await tx.financeStockMovement.count()).toBe(before.movementCount);
      expect(await tx.purchasingReceipt.count()).toBe(before.receiptCount);
      expect(
        await tx.financeStockItem.findUniqueOrThrow({
          where: { id: fixture.itemId },
        }),
      ).toEqual(before.stock);
      expect(
        await tx.inventoryProductOperationCheck.findMany({
          where: { referenceId: row.id },
          orderBy: { evaluatedAt: "asc" },
          select: { action: true },
        }),
      ).toEqual([{ action: "order" }, { action: "dispatch" }]);
    });
  });

  it("rolls back a mismatched claim and blocks revoked suppliers before any books are made", async () => {
    const o = await order();
    await denied(
      call("editor", "POST", sales(o.id), {
        ...request(o),
        address: { ...address, country: "AT" },
      }),
      409,
      "SHIPMENT_DESTINATION_MISMATCH",
    );
    const unclaimed = await fixture.run((tx) =>
      tx.financeSaleOrder.findUniqueOrThrow({ where: { id: o.id } }),
    );
    expect(unclaimed).toMatchObject({
      directFulfillment: false,
      version: o.version,
    });
    const row = await submit(o);
    const release = await okay<DirectFulfillmentSummary>(
      call(
        "owner",
        "POST",
        purchasing(row.id) + "/release",
        selection(row, o.lines),
      ),
    );
    const supplier = await okay<{ version: number }>(
      call("owner", "GET", `/purchasing/suppliers/${supplierId}/dropshipping`),
    );
    await okay(
      call("owner", "PUT", `/purchasing/suppliers/${supplierId}/dropshipping`, {
        version: supplier.version,
        enabled: false,
        countries: [],
      }),
    );
    try {
      await denied(
        call(
          "viewer",
          "POST",
          logistics(row.id) + "/dispatch",
          dispatch(release.version),
        ),
        409,
        "DROPSHIPPING_DESTINATION_BLOCKED",
      );
      await fixture.run(async (tx) => {
        expect(
          await tx.financeDelivery.count({ where: { orderId: o.id } }),
        ).toBe(0);
        expect(
          await tx.logisticsDirectFulfillment.findUniqueOrThrow({
            where: { id: row.id },
          }),
        ).toMatchObject({ state: "released", shipmentId: null });
      });
      const cancelled = await okay<DirectFulfillmentSummary>(
        call("owner", "POST", purchasing(row.id) + "/cancel", {
          expectedVersion: release.version,
          confirmedSupplierNotShipping: true,
        }),
      );
      expect(cancelled.state).toBe("cancelled");
      const restored = await fixture.run((tx) =>
        tx.financeSaleOrder.findUniqueOrThrow({ where: { id: o.id } }),
      );
      expect(restored).toMatchObject({
        directFulfillment: false,
        status: "open",
      });
    } finally {
      const current = await okay<{ version: number }>(
        call(
          "owner",
          "GET",
          `/purchasing/suppliers/${supplierId}/dropshipping`,
        ),
      );
      await okay(
        call(
          "owner",
          "PUT",
          `/purchasing/suppliers/${supplierId}/dropshipping`,
          {
            version: current.version,
            enabled: true,
            countries: ["DE"],
          },
        ),
      );
    }
  });

  it("applies a fresh destination restriction and checks module activation before dispatch", async () => {
    const o = await order();
    const requested = await submit(o);
    const released = await okay<DirectFulfillmentSummary>(
      call(
        "owner",
        "POST",
        purchasing(requested.id) + "/release",
        selection(requested, o.lines),
      ),
    );
    const regulatory = `/inventory/articles/${articleId}/restrictions`;
    const previous = await okay<{ version: number }>(
      call("owner", "GET", regulatory),
    );
    const updated = await okay<{ version: number }>(
      call("owner", "PUT", regulatory, {
        version: previous.version,
        rules: [
          {
            mode: "deny",
            countries: ["DE"],
            actions: ["dispatch"],
            startAt: null,
            endAt: null,
            reason: "Synthetic dispatch hold",
            source: null,
          },
        ],
      }),
    );
    try {
      await denied(
        call(
          "viewer",
          "POST",
          logistics(requested.id) + "/dispatch",
          dispatch(released.version),
        ),
        409,
        "PRODUCT_OPERATION_BLOCKED",
      );
      expect(
        (await okay<DirectSalesView>(call("editor", "GET", sales(o.id))))
          .fulfillment,
      ).toMatchObject({
        state: "released",
        shipmentId: null,
        deliveryId: null,
      });
    } finally {
      await okay(
        call("owner", "PUT", regulatory, {
          version: updated.version,
          rules: [],
        }),
      );
    }
    await okay(call("owner", "PUT", "/modules/purchasing", { enabled: false }));
    try {
      await denied(
        call(
          "viewer",
          "POST",
          logistics(requested.id) + "/dispatch",
          dispatch(released.version),
        ),
        404,
        "MODULE_DISABLED",
      );
    } finally {
      await okay(
        call("owner", "PUT", "/modules/purchasing", { enabled: true }),
      );
    }
    expect(
      await okay(
        call(
          "viewer",
          "POST",
          logistics(requested.id) + "/dispatch",
          dispatch(released.version),
        ),
      ),
    ).toMatchObject({
      state: "dispatched",
    });
    await fixture.run(
      async (tx) => {
        expect(
          await tx.logisticsDirectFulfillment.findFirst({
            where: { id: requested.id },
          }),
        ).toBeNull();
      },
      "owner",
      fixture.otherProjectId,
    );
  });
});
