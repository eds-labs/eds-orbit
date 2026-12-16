import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { ids } from "../../../packages/module-contracts/src/domain-values.ts";
import type {
  DirectCandidates,
  DirectFulfillmentSummary,
  DirectPurchasingDetail,
  DirectPurchaseReleasePreview,
  DirectSalesView,
} from "../../../packages/schemas/src/direct-fulfillment.ts";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft.ts";
import type { SalesOrderReleasePreview } from "../../../packages/schemas/src/sales-order-release.ts";
import type { SupplierOrderMinimumView } from "../../../packages/schemas/src/purchasing-order-minimum.ts";
import type { SupplierFreightView } from "../../../packages/schemas/src/purchasing-freight.ts";
import type { SupplierDropshippingFeeView as FeeView } from "../../../packages/schemas/src/purchasing-dropshipping-fee.ts";
import { buildServer } from "../src/server.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
  deliver,
  reserve,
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
  let customerId: string;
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
  async function order(quantities = [2]) {
    return fixture.run(async (tx, scope) => {
      const offer = await createOffer(tx, scope, {
        ...fixture.offerInput,
        externalKey: randomUUID(),
        snapshot: {
          ...fixture.offerInput.snapshot,
          lines: quantities.map((quantity) => ({
            ...fixture.offerInput.snapshot.lines[0]!,
            quantity,
          })),
          destination: { kind: "delivery", country: "DE" },
        },
      });
      await acceptOffer(tx, scope, offer.id);
      return createOrder(tx, scope, offer.id);
    });
  }
  const sales = (id: string) => `${root}/sales/${id}`;
  async function draft(mixed = false) {
    const line = {
      id: randomUUID(),
      itemId: fixture.itemId,
      description: "Synthetic dispatch product",
      quantity: 2,
      unit: "piece",
      unitNet: "30.00",
      taxBasisPoints: 1900,
    };
    return okay<SalesOrderDraftView>(
      call("owner", "POST", "/finance/sales/order-drafts", {
        id: randomUUID(),
        customerId,
        currency: "EUR",
        address: {
          street: "742 Test Street",
          houseNumber: "16a",
          extra: "Receiving gate 2",
          postalCode: address.postalCode,
          city: address.city,
          countryCode: address.country,
        },
        lines: mixed
          ? [
              line,
              {
                id: randomUUID(),
                description: "Synthetic installation service",
                quantity: 1,
                unit: "hour",
                unitNet: "5.00",
                taxBasisPoints: 1900,
              },
            ]
          : [line],
      }),
    );
  }
  async function releaseDraft(id: string) {
    const path = `/finance/sales/orders/${id}`;
    const { expectedVersion, approvalHash } =
      await okay<SalesOrderReleasePreview>(
        call("owner", "GET", `${path}/release-preview`),
      );
    return okay<Awaited<ReturnType<typeof order>>>(
      call("owner", "POST", `${path}/release`, {
        expectedVersion,
        approvalHash,
        confirmed: true,
      }),
    );
  }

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
    ({ articleId, customerId } = await fixture.run(async (tx, scope) => {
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
      const company = await tx.crmCompany.findUniqueOrThrow({
        where: { id: fixture.companies.customerA!.id },
        select: { counterpartyId: true },
      });
      const customer = await tx.salesCustomerProfile.upsert({
        where: {
          projectId_partnerId: {
            projectId: scope.projectId,
            partnerId: company.counterpartyId!,
          },
        },
        create: {
          ...ids(scope),
          partnerId: company.counterpartyId!,
          number: 913,
        },
        update: {},
      });
      return { articleId: item.articleId!, customerId: customer.id };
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
      const orderLines = await tx.financeSaleLine.findMany({
        where: { orderId: o.id },
        select: { delivered: true, reserved: true, canceled: true },
      });
      expect(
        orderLines.map(({ delivered, reserved, canceled }) => ({
          delivered: delivered.toString(),
          reserved: reserved.toString(),
          canceled: canceled.toString(),
        })),
      ).toEqual([{ delivered: "2", reserved: "0", canceled: "0" }]);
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

  it("carries the frozen Sales draft recipient into one direct fulfillment and one native delivery", async () => {
    const saved = await draft();
    const before = await okay<DirectSalesView>(
      call("editor", "GET", sales(saved.id)),
    );
    expect(before).toMatchObject({
      fulfillment: null,
      requestContext: {
        canRequest: false,
        blockReason: "not_released",
        address: null,
      },
    });
    const released = await releaseDraft(saved.id);
    const frozen = {
      name: saved.customerName,
      street: "742 Test Street 16a\nReceiving gate 2",
      postalCode: address.postalCode,
      city: address.city,
      country: address.country,
    };
    const read = () =>
      okay<DirectSalesView>(call("editor", "GET", sales(saved.id)));
    expect(await read()).toEqual({
      fulfillment: null,
      requestContext: {
        expectedVersion: released.version,
        country: frozen.country,
        address: frozen,
        canRequest: true,
        blockReason: null,
      },
    });
    await denied(call("outsider", "GET", sales(saved.id)), 404, "NOT_FOUND");
    const body = { ...request(released), address: frozen };
    await denied(
      call("editor", "POST", sales(saved.id), {
        ...body,
        address: { ...frozen, city: "Hamburg" },
      }),
      409,
      "SHIPMENT_DESTINATION_MISMATCH",
    );
    expect((await read()).requestContext?.canRequest).toBe(true);
    const sameDestination = {
      ...body,
      address: { ...frozen, street: frozen.street.replace("\n", " ") },
    };
    const submitted = await okay<DirectSalesView>(
      call("editor", "POST", sales(saved.id), sameDestination),
    );
    const row = submitted.fulfillment!;
    expect(
      await okay(call("editor", "POST", sales(saved.id), sameDestination)),
    ).toEqual(submitted);
    await denied(
      call("editor", "POST", sales(saved.id), {
        ...body,
        requestId: randomUUID(),
        expectedVersion: released.version + 1,
      }),
      409,
      "ORDER_DIRECT_FULFILLMENT",
    );
    const ordered = await okay<DirectFulfillmentSummary>(
      call(
        "owner",
        "POST",
        purchasing(row.id) + "/release",
        selection(row, released.lines),
      ),
    );
    expect(
      (
        await okay<DirectPurchasingDetail>(
          call("owner", "GET", purchasing(row.id)),
        )
      ).released?.address,
    ).toEqual(frozen);
    const stockBefore = await fixture.run(async (tx) => ({
      moves: await tx.financeStockMovement.count(),
      receipts: await tx.purchasingReceipt.count(),
      balance: await tx.financeStockItem.findUniqueOrThrow({
        where: { id: fixture.itemId },
      }),
    }));
    const shipmentBody = dispatch(ordered.version);
    const sent = await okay<DirectFulfillmentSummary>(
      call("viewer", "POST", logistics(row.id) + "/dispatch", shipmentBody),
    );
    expect(await read()).toMatchObject({
      fulfillment: {
        id: row.id,
        state: "dispatched",
        deliveryId: sent.deliveryId,
      },
      requestContext: {
        canRequest: false,
        blockReason: "already_claimed",
        address: null,
      },
    });
    expect(
      await okay(
        call(
          "editor",
          "GET",
          `/finance/sales/records/delivery/${sent.deliveryId}`,
        ),
      ),
    ).toMatchObject({
      id: sent.deliveryId,
      kind: "delivery",
      deliveryKind: "direct",
    });
    await fixture.run(async (tx) => {
      expect(
        await tx.logisticsDirectFulfillment.count({
          where: { salesOrderId: saved.id },
        }),
      ).toBe(1);
      expect(
        await tx.financeDelivery.findMany({ where: { orderId: saved.id } }),
      ).toMatchObject([
        {
          id: sent.deliveryId,
          lines: [{ lineId: released.lines[0]!.id, quantity: 2 }],
          directFulfillment: true,
        },
      ]);
      expect(await tx.financeStockMovement.count()).toBe(stockBefore.moves);
      expect(await tx.purchasingReceipt.count()).toBe(stockBefore.receipts);
      expect(
        await tx.financeStockItem.findUniqueOrThrow({
          where: { id: fixture.itemId },
        }),
      ).toEqual(stockBefore.balance);
    });
  });

  it("explains whole-order limits and preserves a warehouse reservation or partial delivery", async () => {
    const mixedDraft = await draft(true);
    const mixed = await releaseDraft(mixedDraft.id);
    const read = (id: string) =>
      okay<DirectSalesView>(call("editor", "GET", sales(id)));
    expect((await read(mixed.id)).requestContext).toMatchObject({
      canRequest: false,
      blockReason: "mixed_order",
    });
    await denied(
      call("editor", "POST", sales(mixed.id), {
        ...request(mixed),
        address: {
          ...address,
          name: mixedDraft.customerName,
          street: "742 Test Street 16a\nReceiving gate 2",
        },
      }),
      409,
      "ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT",
    );

    const warehouse = await order();
    const positions = [{ lineId: warehouse.lines[0]!.id, quantity: 1 }];
    await fixture.run((tx, scope) =>
      reserve(tx, scope, warehouse.id, {
        externalKey: randomUUID(),
        lines: positions,
      }),
    );
    const reject = async () => {
      const current = await read(warehouse.id);
      expect(current).toMatchObject({
        fulfillment: null,
        requestContext: { canRequest: false, blockReason: "warehouse_touched" },
      });
      await denied(
        call("editor", "POST", sales(warehouse.id), {
          ...request(warehouse),
          expectedVersion: current.requestContext!.expectedVersion,
        }),
        409,
        "ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT",
      );
    };
    await reject();
    await fixture.run((tx, scope) =>
      deliver(tx, scope, warehouse.id, {
        externalKey: randomUUID(),
        deliveredOn: "2026-03-06",
        lines: positions,
      }),
    );
    await reject();
    await fixture.run(async (tx) => {
      expect(
        await tx.logisticsDirectFulfillment.count({
          where: { salesOrderId: { in: [warehouse.id, mixed.id] } },
        }),
      ).toBe(0);
    });
  });

  it("keeps historical fulfillment visible while an optional module blocks new submissions", async () => {
    const existing = await submit(await order());
    const outstanding = await order();
    await okay(call("owner", "PUT", "/modules/purchasing", { enabled: false }));
    try {
      expect(
        await okay(call("editor", "GET", sales(existing.salesOrderId))),
      ).toMatchObject({
        fulfillment: { id: existing.id, state: "requested" },
      });
      expect(
        await okay(call("editor", "GET", sales(outstanding.id))),
      ).toMatchObject({
        fulfillment: null,
        requestContext: {
          canRequest: false,
          blockReason: "module_unavailable",
        },
      });
      await denied(
        call("editor", "POST", sales(outstanding.id), request(outstanding)),
        404,
        "MODULE_DISABLED",
      );
    } finally {
      await okay(
        call("owner", "PUT", "/modules/purchasing", { enabled: true }),
      );
    }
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

  const feePath = () => `/purchasing/suppliers/${supplierId}/dropshipping-fee`;
  const getFee = () => okay<FeeView>(call("owner", "GET", feePath()));
  const setFee = async (fee: FeeView["fee"]) => {
    const { version } = await getFee();
    return okay<FeeView>(call("owner", "PUT", feePath(), { version, fee }));
  };

  it("authorizes and versions fee changes while distinguishing zero from unset", async () => {
    const original = await getFee();
    expect(original.fee).toBeNull();
    const body = {
      version: original.version,
      fee: { currency: "EUR", net: "0" },
    };
    await denied(call("viewer", "GET", feePath()), 403, "FORBIDDEN");
    await denied(call("viewer", "PUT", feePath(), body), 403, "FORBIDDEN");
    await denied(call("outsider", "GET", feePath()), 404, "NOT_FOUND");
    await denied(
      call("owner", "PUT", feePath(), {
        ...body,
        fee: { currency: "ZZZ", net: "1" },
      }),
      422,
      "CURRENCY_UNSUPPORTED",
    );
    for (const net of ["-1", "1.1234567", "1000000000000"]) {
      expect(
        (
          await call("owner", "PUT", feePath(), {
            ...body,
            fee: { currency: "EUR", net },
          })
        ).statusCode,
      ).toBe(400);
    }
    const zero = await okay<FeeView>(call("owner", "PUT", feePath(), body));
    expect(zero).toEqual({
      version: original.version + 1,
      fee: { currency: "EUR", net: "0.000000" },
    });
    try {
      await denied(
        call("owner", "PUT", feePath(), { ...body, fee: null }),
        409,
        "VERSION_CONFLICT",
      );
      const unchanged = await okay<FeeView>(
        call("owner", "PUT", feePath(), {
          version: zero.version,
          fee: { currency: "eur", net: "0.0" },
        }),
      );
      expect(unchanged).toEqual(zero);
    } finally {
      expect((await setFee(null)).fee).toBeNull();
    }
  });

  it("multiplies the exact net by each ordered quantity and freezes one supplier fee across retries", async () => {
    const rated = await setFee({ currency: "EUR", net: "2.000009" });
    try {
      const o = await order([2, 3]);
      const row = await submit(o);
      const choices = await okay<DirectCandidates>(
        call("owner", "GET", purchasing(row.id) + "/candidates"),
      );
      expect(choices.suppliers).toMatchObject([
        { supplierId, supplierVersion: rated.version, fee: rated.fee },
      ]);

      const path = purchasing(row.id) + "/release";
      const choice = selection(row, o.lines);
      await denied(
        call("owner", "POST", path, choice),
        409,
        "DROPSHIPPING_FEE_VERSION_CONFLICT",
      );
      const body = { ...choice, expectedSupplierVersion: rated.version };
      const [first, retry] = await Promise.all([
        okay<DirectFulfillmentSummary>(call("owner", "POST", path, body)),
        okay<DirectFulfillmentSummary>(call("owner", "POST", path, body)),
      ]);
      expect(first).toEqual(retry);
      const frozen = {
        goodsNet: "35.625005",
        fee: { currency: "EUR", net: "2.000009" },
        totalNet: "37.625014",
      };
      await setFee({ currency: "USD", net: "99" });
      expect(await okay(call("owner", "POST", path, body))).toEqual(first);
      const released = await okay<DirectPurchasingDetail>(
        call("owner", "GET", purchasing(row.id)),
      );
      expect(released.released?.quote.amounts).toEqual(frozen);
      expect(released.released?.quote.supplierVersion).toBe(rated.version);
      expect(released.released?.quote.lines).toMatchObject([
        { quantity: 2 },
        { quantity: 3 },
      ]);
      const salesRead = await okay(call("editor", "GET", sales(o.id)));
      const logisticsRead = await okay(
        call("viewer", "GET", root + "/logistics"),
      );
      const ordinarySupplierRead = await okay(
        call("viewer", "GET", `/purchasing/suppliers/${supplierId}`),
      );
      for (const result of [salesRead, logisticsRead, ordinarySupplierRead]) {
        expect(JSON.stringify(result)).not.toContain("2.000009");
        expect(JSON.stringify(result)).not.toContain("37.625014");
      }
      const sent = await okay<DirectFulfillmentSummary>(
        call(
          "viewer",
          "POST",
          logistics(row.id) + "/dispatch",
          dispatch(first.version),
        ),
      );
      expect(sent.state).toBe("dispatched");
      expect(
        (
          await okay<DirectPurchasingDetail>(
            call("owner", "GET", purchasing(row.id)),
          )
        ).released?.quote.amounts,
      ).toEqual(frozen);
    } finally {
      await setFee(null);
    }
  });

  it("blocks mismatched currency and stale reviews and then releases a confirmed zero fee", async () => {
    const foreign = await setFee({ currency: "USD", net: "3.75" });
    try {
      const o = await order();
      const row = await submit(o);
      const choice = {
        ...selection(row, o.lines),
        expectedSupplierVersion: foreign.version,
      };
      const path = purchasing(row.id) + "/release";
      await denied(
        call("owner", "POST", path, choice),
        409,
        "DROPSHIPPING_FEE_CURRENCY_MISMATCH",
      );
      const zero = await setFee({ currency: "EUR", net: "0" });
      await denied(
        call("owner", "POST", path, choice),
        409,
        "DROPSHIPPING_FEE_VERSION_CONFLICT",
      );
      const requested = await okay<DirectPurchasingDetail>(
        call("owner", "GET", purchasing(row.id)),
      );
      expect(requested).toMatchObject({
        state: "requested",
        released: null,
        version: row.version,
      });
      await okay(
        call("owner", "POST", path, {
          ...choice,
          expectedSupplierVersion: zero.version,
        }),
      );
      expect(
        (
          await okay<DirectPurchasingDetail>(
            call("owner", "GET", purchasing(row.id)),
          )
        ).released?.quote.amounts,
      ).toEqual({
        goodsNet: "14.250002",
        fee: { currency: "EUR", net: "0.000000" },
        totalNet: "14.250002",
      });
    } finally {
      await setFee(null);
    }
  });

  it("keeps a historical release readable and dispatchable when its snapshot has no amounts", async () => {
    const o = await order();
    const row = await submit(o);
    const path = purchasing(row.id);
    const body = selection(row, o.lines);
    const initial = await okay<DirectFulfillmentSummary>(
      call("owner", "POST", path + "/release", body),
    );
    const issued = await okay<DirectPurchasingDetail>(
      call("owner", "GET", path),
    );
    expect(issued.released?.quote.amounts).toEqual({
      goodsNet: "14.250002",
      fee: null,
      totalNet: "14.250002",
    });
    // Reproduce the exact pre-fee stored shape while retaining the historical release hash.
    await fixture.run(async (tx) => {
      await tx.$executeRaw`UPDATE "LogisticsDirectFulfillment" SET quote = quote #- '{quote,amounts}' WHERE id = ${row.id}::uuid`;
    });
    await setFee({ currency: "USD", net: "99" });
    try {
      expect(
        await okay(call("owner", "POST", path + "/release", body)),
      ).toEqual(initial);
      const legacy = await okay<DirectPurchasingDetail>(
        call("owner", "GET", path),
      );
      expect(legacy.released?.quote).not.toHaveProperty("amounts");
      expect(
        await okay(
          call(
            "viewer",
            "POST",
            logistics(row.id) + "/dispatch",
            dispatch(initial.version),
          ),
        ),
      ).toMatchObject({
        state: "dispatched",
      });
    } finally {
      await setFee(null);
    }
  });

  it("uses goods net alone for the threshold, binds the direct preview and freezes both charges", async () => {
    await setFee({ currency: "EUR", net: "5" });
    const minimumPath = `/purchasing/suppliers/${supplierId}/order-minimum`;
    const setMinimum = async (
      minimumOrder: SupplierOrderMinimumView["minimumOrder"],
    ) => {
      const { version } = await okay<SupplierOrderMinimumView>(
        call("owner", "GET", minimumPath),
      );
      return okay<SupplierOrderMinimumView>(
        call("owner", "PUT", minimumPath, { version, minimumOrder }),
      );
    };
    try {
      const minimum = await setMinimum({
        currency: "EUR",
        minimumNet: "16",
        surchargeNet: null,
      });
      const o = await order();
      const row = await submit(o);
      const path = purchasing(row.id);
      const choice = selection(row, o.lines);
      const forVersion = (expectedSupplierVersion: number) => ({
        ...choice,
        expectedSupplierVersion,
      });
      const previewFor = (version: number) =>
        okay<DirectPurchaseReleasePreview>(
          call("owner", "POST", path + "/issue-amounts", forVersion(version)),
        );
      const blocked = await previewFor(minimum.version);
      expect(blocked).toMatchObject({
        state: "minimum_blocked",
        amounts: {
          goodsNet: "14.250002",
          totalNet: "19.250002",
          minimumOrder: { appliedSurchargeNet: null },
        },
        fee: { currency: "EUR", net: "5.000000" },
      });
      await denied(
        call("owner", "POST", path + "/release", {
          ...forVersion(minimum.version),
          expectedPreviewToken: blocked.previewToken,
        }),
        409,
        "PURCHASE_MINIMUM_ORDER_VALUE",
      );
      expect(
        (await okay<DirectPurchasingDetail>(call("owner", "GET", path)))
          .released,
      ).toBeNull();

      const withFee = await setMinimum({
        currency: "EUR",
        minimumNet: "16",
        surchargeNet: "2.000009",
      });
      const review = await previewFor(withFee.version);
      expect(review).toMatchObject({
        state: "ready",
        amounts: {
          goodsNet: "14.250002",
          totalNet: "21.250011",
          minimumOrder: { appliedSurchargeNet: "2.000009" },
        },
      });
      await denied(
        call("owner", "POST", path + "/release", forVersion(withFee.version)),
        409,
        "PURCHASE_MINIMUM_PREVIEW_CHANGED",
      );
      await denied(
        call("owner", "POST", path + "/release", {
          ...forVersion(withFee.version),
          expectedPreviewToken: blocked.previewToken,
        }),
        409,
        "PURCHASE_MINIMUM_PREVIEW_CHANGED",
      );
      const source = await fixture.run((tx) =>
        tx.purchasingSupplierSource.findUniqueOrThrow({
          where: { id: sourceId },
          select: { version: true },
        }),
      );
      await okay(
        call(
          "owner",
          "POST",
          `/purchasing/suppliers/${supplierId}/sources/${sourceId}/prices`,
          {
            version: source.version,
            unitCode: "piece",
            currency: "EUR",
            net: "7.125003",
            validFrom: "2026-01-02",
          },
        ),
      );
      await denied(
        call("owner", "POST", path + "/release", {
          ...forVersion(withFee.version),
          expectedPreviewToken: review.previewToken,
        }),
        409,
        "PURCHASE_MINIMUM_PREVIEW_CHANGED",
      );
      const repriced = await previewFor(withFee.version);
      expect(repriced).toMatchObject({
        supplierVersion: withFee.version,
        state: "ready",
        amounts: { goodsNet: "14.250006", totalNet: "21.250015" },
      });
      const release = {
        ...forVersion(withFee.version),
        expectedPreviewToken: repriced.previewToken,
      };
      const issued = await okay<DirectFulfillmentSummary>(
        call("owner", "POST", path + "/release", release),
      );
      await setMinimum({
        currency: "USD",
        minimumNet: "100",
        surchargeNet: null,
      });
      expect(
        await okay(call("owner", "POST", path + "/release", release)),
      ).toEqual(issued);
      expect(
        (await okay<DirectPurchasingDetail>(call("owner", "GET", path)))
          .released?.quote.amounts,
      ).toEqual({ ...repriced.amounts, fee: repriced.fee });
      expect(
        await okay(
          call(
            "viewer",
            "POST",
            logistics(row.id) + "/dispatch",
            dispatch(issued.version),
          ),
        ),
      ).toMatchObject({ state: "dispatched" });
    } finally {
      await setMinimum(null);
      await setFee(null);
    }
  });

  it("reviews and pins direct freight independently of the minimum and dropshipping fees", async () => {
    const minimumPath = `/purchasing/suppliers/${supplierId}/order-minimum`;
    const freightPath = `/purchasing/suppliers/${supplierId}/freight`;
    const changeMinimum = async (
      minimumOrder: SupplierOrderMinimumView["minimumOrder"],
    ) => {
      const { version } = await okay<SupplierOrderMinimumView>(
        call("owner", "GET", minimumPath),
      );
      await okay(call("owner", "PUT", minimumPath, { version, minimumOrder }));
    };
    const changeFreight = async (freight: SupplierFreightView["freight"]) => {
      const { version } = await okay<SupplierFreightView>(
        call("owner", "GET", freightPath),
      );
      return okay<SupplierFreightView>(
        call("owner", "PUT", freightPath, { version, freight }),
      );
    };
    const source = await fixture.run((tx) =>
      tx.purchasingSupplierSource.findUniqueOrThrow({
        where: { id: sourceId },
        select: { version: true },
      }),
    );
    await okay(
      call(
        "owner",
        "POST",
        `/purchasing/suppliers/${supplierId}/sources/${sourceId}/prices`,
        {
          version: source.version,
          unitCode: "piece",
          currency: "EUR",
          net: "7.125003",
          validFrom: "2026-01-03",
        },
      ),
    );
    await setFee({ currency: "EUR", net: "5" });
    await changeMinimum({
      currency: "EUR",
      minimumNet: "16",
      surchargeNet: "2.000009",
    });
    const rate = await changeFreight({
      currency: "EUR",
      net: "3.500001",
      freeFromNet: "15",
    });
    try {
      const o = await order();
      const row = await submit(o);
      const path = purchasing(row.id);
      const chosen = {
        ...selection(row, o.lines),
        expectedSupplierVersion: rate.version,
      };
      const preview = await okay<DirectPurchaseReleasePreview>(
        call("owner", "POST", path + "/issue-amounts", chosen),
      );
      expect(preview).toMatchObject({
        state: "ready",
        fee: { currency: "EUR", net: "5.000000" },
        amounts: {
          goodsNet: "14.250006",
          totalNet: "24.750016",
          minimumOrder: { appliedSurchargeNet: "2.000009" },
          freight: {
            waived: false,
            freeFromNet: "15.000000",
            appliedFreightNet: "3.500001",
          },
        },
      });
      const confirmed = {
        ...chosen,
        expectedPreviewToken: preview.previewToken,
      };
      const released = await okay<DirectFulfillmentSummary>(
        call("owner", "POST", path + "/release", confirmed),
      );
      await changeFreight({ currency: "USD", net: "100", freeFromNet: "0" });
      const repeat = await okay<DirectFulfillmentSummary>(
        call("owner", "POST", path + "/release", confirmed),
      );
      expect(repeat).toEqual(released);
      expect(
        (await okay<DirectPurchasingDetail>(call("owner", "GET", path)))
          .released?.quote.amounts,
      ).toEqual({ ...preview.amounts, fee: preview.fee });
      expect(
        await okay(
          call(
            "viewer",
            "POST",
            logistics(row.id) + "/dispatch",
            dispatch(released.version),
          ),
        ),
      ).toMatchObject({
        state: "dispatched",
      });
    } finally {
      await changeFreight(null);
      await changeMinimum(null);
      await setFee(null);
    }
  });
  it("rechecks the customer and supplier block at direct purchase release without changing past commitments", async () => {
    const o = await order();
    const untouched = await order();
    const body = request(o);
    const submitted = await okay<DirectSalesView>(
      call("editor", "POST", sales(o.id), body),
    );
    const row = submitted.fulfillment!;
    const path = purchasing(row.id);
    const chosen = selection(row, o.lines);
    const [buyer, supplier] = await fixture.run(async (tx) => {
      const member = await tx.crmCompany.findUniqueOrThrow({
        where: { id: fixture.offerInput.companyId },
        select: { counterpartyId: true },
      });
      const vendor = await tx.purchasingSupplier.findUniqueOrThrow({
        where: { id: supplierId },
        select: { partnerId: true },
      });
      return [member.counterpartyId, vendor.partnerId] as const;
    });
    const setBlock = (id: string, blocked: boolean) =>
      fixture.run((tx, scope) =>
        tx.financeCounterparty.updateMany({
          where: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            id,
          },
          data: {
            blockedAt: blocked ? new Date() : null,
            version: { increment: 1 },
          },
        }),
      );
    try {
      await setBlock(buyer, true);
      await denied(
        call("editor", "POST", sales(untouched.id), request(untouched)),
        409,
        "PARTNER_BLOCKED",
      );
      expect(await okay(call("editor", "POST", sales(o.id), body))).toEqual(
        submitted,
      );
      await denied(
        call("owner", "POST", path + "/issue-amounts", chosen),
        409,
        "PARTNER_BLOCKED",
      );
      await denied(
        call("owner", "POST", path + "/release", chosen),
        409,
        "PARTNER_BLOCKED",
      );
      await setBlock(buyer, false);
      await setBlock(supplier, true);
      expect(
        (
          await okay<DirectCandidates>(
            call("owner", "GET", path + "/candidates"),
          )
        ).suppliers,
      ).not.toContainEqual(expect.objectContaining({ supplierId }));
      await denied(
        call("owner", "POST", path + "/release", chosen),
        409,
        "PARTNER_BLOCKED",
      );
      await setBlock(supplier, false);
      const released = await okay<DirectFulfillmentSummary>(
        call("owner", "POST", path + "/release", chosen),
      );
      expect(released.state).toBe("released");

      await setBlock(buyer, true);
      await setBlock(supplier, true);
      expect(
        await okay(call("owner", "POST", path + "/release", chosen)),
      ).toEqual(released);
      const saved = await okay<DirectFulfillmentSummary>(
        call(
          "viewer",
          "POST",
          logistics(row.id) + "/dispatch",
          dispatch(released.version),
        ),
      );
      expect(saved.state).toBe("dispatched");
    } finally {
      await setBlock(buyer, false);
      await setBlock(supplier, false);
    }
  });
});
