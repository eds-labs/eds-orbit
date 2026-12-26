import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scopedRead } from "../../../packages/db/src/index.ts";
import type { OrderReviewPolicy } from "../../../packages/schemas/src/sales-order-review.ts";
import { emptyTechnicalData } from "../../../packages/schemas/src/inventory-regulatory-technical.ts";
import {
  salesDeliveryAssistantView,
  salesDeliveryPreviewView,
  salesDispatchDeliveryAssistantView,
} from "../../../packages/schemas/src/sales-delivery-assistant.ts";
import { salesDispatchDetail, salesDispatchEligibility } from "../../../packages/schemas/src/sales-dispatch-workspace.ts";
import { salesRecordView } from "../../../packages/schemas/src/sales-record.ts";
import {
  salesShippingReadinessQueueView,
  salesShippingReadinessView,
} from "../../../packages/schemas/src/sales-shipping-readiness.ts";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft.ts";
import { autoReleaseImportedCommerceOrder } from "../src/modules/sales/contract.ts";
import { saveOrderReviewHold } from "../src/modules/sales/order-review-access.ts";
import { evaluateOrderReview } from "../src/modules/sales/order-review-evaluation.ts";
import * as contributions from "../src/platform/modules/contributions.ts";
import { createStockItem, moveStock } from "../src/modules/inventory/contract.ts";
import { saveTechnicalSafety } from "../src/modules/inventory/regulatory-technical-data.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)("Sales shipping readiness", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let fixture: Awaited<ReturnType<typeof shippingFixture>>;
  let customerId: string;
  let shippingMethodId: string;
  let pricedShippingMethodId: string;
  let issuerReleaseId: string;
  const actors = ["owner", "editor", "viewer", "outsider"] as const;
  const cookies = new Map<(typeof actors)[number], string>();

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_FINANCE: "true",
      ORBIT_SALES: "true",
      ORBIT_INVENTORY: "true",
      ORBIT_LOGISTICS: "true",
      ORBIT_ENTITLEMENT_MODE: "internal",
      ORBIT_SALES_AUTO_RESERVE_RECEIPTS: "false",
      ORBIT_SALES_DISPATCH_WORKSPACE: "true",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    })) vi.stubEnv(key, value);
    app = await buildServer();
    fixture = await shippingFixture();
    const inventoryRole = {
      projectId: fixture.projectId, userId: fixture.people.editor!.id, moduleId: "inventory",
    };
    await authDb.projectMemberModuleRole.upsert({
      where: { projectId_userId_moduleId: inventoryRole },
      create: { ...inventoryRole, workspaceId: fixture.workspaceId, role: "none" },
      update: { role: "none" },
    });
    await fixture.run(async (tx, scope) => {
      const tenant = { projectId: scope.projectId, workspaceId: scope.workspaceId };
      const company = await tx.crmCompany.findUniqueOrThrow({
        where: { id: fixture.companies.customerA!.id },
      });
      const partnerId = company.counterpartyId!;
      customerId = (await tx.salesCustomerProfile.upsert({
        where: { projectId_partnerId: { projectId: scope.projectId, partnerId } },
        create: { ...tenant, id: randomUUID(), partnerId, number: 913 },
        update: {},
      })).id;
      issuerReleaseId = (await tx.financeIssuerRelease.create({
        data: {
          ...tenant, id: randomUUID(), profileVersion: 1, approvedBy: scope.userId,
          snapshot: {
            legalName: "Synthetic dispatch issuer",
            address: { street: "1 Test Lane", postalCode: "10115", city: "Berlin", country: "DE" },
          },
        },
      })).id;
      const sender = await tx.logisticsSenderProfile.create({
        data: {
          ...tenant, id: randomUUID(), code: "READINESS-SENDER", name: "Synthetic dispatch",
          address: {
            name: "Synthetic dispatch", street: "1 Test Lane",
            postalCode: "10115", city: "Berlin", country: "DE",
          },
        },
      });
      const carrier = await tx.logisticsCarrier.create({
        data: { ...tenant, id: randomUUID(), code: "READINESS-CARRIER", name: "Synthetic carrier" },
      });
      const account = await tx.logisticsCarrierAccount.create({
        data: {
          ...tenant, id: randomUUID(), code: "READINESS-ACCOUNT", name: "Synthetic carrier account",
          carrierId: carrier.id, environment: "manual", productCodes: ["standard"],
          capabilities: { tracking: false, pdfLabel: false, insurance: false },
        },
      });
      shippingMethodId = (await tx.logisticsShippingMethod.create({
        data: {
          ...tenant, id: randomUUID(), code: "READINESS-STANDARD", name: "Synthetic standard",
          type: "standard", senderProfileId: sender.id, accountId: account.id, productCode: "standard",
        },
      })).id;
      pricedShippingMethodId = (await tx.logisticsShippingMethod.create({
        data: {
          ...tenant, id: randomUUID(), code: "READINESS-PRICED", name: "Synthetic priced shipping",
          type: "standard", senderProfileId: sender.id, accountId: account.id, productCode: "standard",
          baseAmount: "5.00", baseCurrency: "EUR",
        },
      })).id;
    });
    for (const [index, actor] of actors.entries()) {
      const { email, password } = fixture.people[actor]!;
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${85 + index}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(response.statusCode).toBe(200);
      const header = response.headers["set-cookie"];
      cookies.set(actor, (Array.isArray(header) ? header : [header])
        .map((value) => value!.split(";")[0]).join("; "));
    }
  });

  afterAll(async () => {
    await app?.close();
    if (fixture) {
      await authDb.workspace.deleteMany({ where: { id: fixture.workspaceId } });
      await authDb.user.deleteMany({
        where: { id: { in: Object.values(fixture.people).map(({ id }) => id) } },
      });
    }
    vi.unstubAllEnvs();
  });

  function request(
    method: "GET" | "POST" | "PUT",
    path: string,
    payload?: object,
    actor: (typeof actors)[number] = "owner",
    projectId = fixture.projectId,
  ) {
    return app.inject({
      method,
      url: `/api/projects/${projectId}/finance/sales${path}`,
      headers: { origin: process.env.APP_ORIGIN!, cookie: cookies.get(actor)! },
      payload,
    });
  }

  async function okay<T = unknown>(result: ReturnType<typeof request>): Promise<T> {
    const response = await result;
    expect(response.statusCode, response.body).toBe(200);
    return response.json();
  }

  async function read(path: string) {
    const response = await request("GET", path);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    return salesShippingReadinessView.parse(response.json());
  }

  function postReceipt(itemId: string, quantity: number) {
    return fixture.run((tx, scope) => moveStock(tx, scope, itemId, {
      kind: "receipt", externalKey: randomUUID(), delta: quantity,
      reason: "Synthetic shipping readiness receipt",
    }));
  }

  async function stock(available: number) {
    const item = await fixture.run((tx, scope) => createStockItem(tx, scope, {
      sku: `READY-${randomUUID()}`, variant: "Synthetic stock",
      unit: "piece", location: "Test warehouse",
    }));
    if (available) await postReceipt(item.id, available);
    return item.id;
  }

  function orderDraft(
    itemId: string,
    { withMethod = true, withAddress = true } = {},
  ) {
    return {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      address: {
        street: "Synthetic delivery street", houseNumber: "16a",
        postalCode: "10115", city: "Berlin", countryCode: "DE",
      },
      terms: {
        shippingAddress: withAddress ? "billing" : null,
        ...(withMethod && { shippingMethodId }),
      },
      lines: [{
        id: randomUUID(), description: "Synthetic stock position",
        itemId, quantity: 10, unit: "piece", unitNet: "30.00", taxBasisPoints: 1900,
      }],
    };
  }

  async function release(
    available: number,
    options?: Parameters<typeof orderDraft>[1],
  ) {
    const itemId = await stock(available);
    const order = await okay<{ id: string }>(request("POST", "/order-drafts/save-and-release", {
      requestId: randomUUID(),
      draft: orderDraft(itemId, options),
    }));
    const path = `/orders/${order.id}/shipping-readiness`;
    return { path, orderId: order.id, itemId };
  }

  function policy(path: string, expectedPolicyVersion: number, partialDeliveryAllowed: boolean) {
    return request("PUT", path + "/policy", { expectedPolicyVersion, partialDeliveryAllowed });
  }

  function claim(path: string, readinessToken: string, requestId = randomUUID()) {
    return request("POST", path + "/confirm-pick", { requestId, readinessToken });
  }

  async function queue(includeBlocked = false) {
    const items = [];
    let cursor: string | null = null;
    const visited = new Set<string>();
    do {
      const query = new URLSearchParams({ pageSize: "1", includeBlocked: String(includeBlocked) });
      if (cursor) query.set("cursor", cursor);
      const page = salesShippingReadinessQueueView.parse(
        await okay(request("GET", `/shipping-readiness?${query}`)),
      );
      items.push(...page.items);
      cursor = page.nextCursor;
      if (cursor) {
        expect(visited.has(cursor)).toBe(false);
        visited.add(cursor);
      }
    } while (cursor);
    return items;
  }

  it("simulates trusted payment evidence and competing stock positions without writing, and enforces a hold in native release", async () => {
    const paymentMethodId = await fixture.run(async (tx, scope) => {
      const row = await tx.financePaymentCondition.create({ data: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        id: randomUUID(),
        kind: "method",
        code: "REVIEW-ONLINE",
        name: "Synthetic approved online payment",
      } });
      return row.id;
    });
    const itemId = await stock(12);
    const draft = orderDraft(itemId);
    const { id } = await okay<SalesOrderDraftView>(request("POST", "/order-drafts", {
      ...draft,
      terms: { ...draft.terms, paymentMethodId },
      lines: [draft.lines[0], { ...draft.lines[0], id: randomUUID() }],
    }));
    const scope = fixture.scope();
    const policy = {
      mode: "automatic",
      stock: "full",
      partialDelivery: false,
      payments: [{ methodId: paymentMethodId, kind: "prepaid" }],
    } satisfies OrderReviewPolicy;
    const evidence = {
      state: "paid",
      reference: "Synthetic verified payment",
      verifiedAt: new Date().toISOString(),
      currency: "EUR",
      amount: "714.00",
    } as const;

    const pending = await scopedRead(scope.workspaceId, scope.projectId, (tx) =>
      evaluateOrderReview(tx, scope, id, policy),
    );
    expect(pending.reasons).toContainEqual({ code: "ORDER_REVIEW_PAYMENT_REQUIRED", level: "waiting" });
    expect(pending.reasons).toContainEqual({ code: "ORDER_REVIEW_STOCK_SHORT", level: "review" });

    const approvedBackorder = await scopedRead(scope.workspaceId, scope.projectId, (tx) =>
      evaluateOrderReview(tx, scope, id, { ...policy, stock: "backorder", partialDelivery: true }, evidence),
    );
    expect(approvedBackorder.reasons).toEqual([{ code: "ORDER_REVIEW_STOCK_SHORT", level: "informational" }]);
    expect(approvedBackorder.readyAfterRelease).toBe(true);
    expect(approvedBackorder.stockItemIds).toEqual([itemId]);
    const noWrites = await fixture.run(async (tx) => ({
      order: await tx.financeSaleOrder.findUnique({ where: { id }, select: { status: true } }),
      position: await tx.financeStockItem.findUnique({ where: { id: itemId }, select: { reserved: true } }),
    }));
    expect(noWrites).toEqual({ order: { status: "draft" }, position: { reserved: 0 } });

    vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "true");
    try {
      await fixture.run((tx, s) => saveOrderReviewHold(tx, s, "order", id, {
        active: true,
        reason: "Synthetic release hold",
        expectedVersion: 0,
      }));
      const response = await request("POST", `/orders/${id}/release`, {
        expectedVersion: approvedBackorder.expectedVersion,
        approvalHash: approvedBackorder.approvalHash,
        destinationKind: "delivery",
        confirmed: true,
      });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ error: { code: "SALES_ORDER_REVIEW_HOLD" } });
    } finally {
      vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "false");
    }
  });

  it.each(["delivery-assistant", "dispatch-delivery-assistant"])(
    "%s prepares reserved goods and the existing commercial shipping charge",
    async (endpoint) => {
      const draft = orderDraft(await stock(10));
      const { id } = await okay<{ id: string }>(
        request("POST", "/order-drafts/save-and-release", {
          requestId: randomUUID(),
          draft: {
            ...draft,
            terms: { ...draft.terms, shippingMethodId: pricedShippingMethodId },
          },
        }),
      );
      const orderPath = `/orders/${id}`;
      const record = salesRecordView.parse(
        await okay(request("GET", `/records/order/${id}`)),
      );
      const [goods, charge] = record.lines.map(({ id }) => id);
      expect(record.lines[1]).toMatchObject({
        shippingCharge: true,
        reserved: 0,
      });
      expect(await read(orderPath + "/shipping-readiness")).toMatchObject({
        state: "ready",
        lines: [{ lineId: goods, ready: 10 }],
      });
      expect(record.availability).toBe("reserved");

      const assistantPath = orderPath + "/" + endpoint;
      const assistantSchema =
        endpoint === "dispatch-delivery-assistant"
          ? salesDispatchDeliveryAssistantView
          : salesDeliveryAssistantView;
      const assistant = assistantSchema.parse(
        await okay(request("GET", assistantPath)),
      );
      expect(assistant.lines).toMatchObject([
        { lineId: goods, physical: true, recommended: 10 },
        { lineId: charge, physical: false, recommended: 1 },
      ]);
      const input = {
        deliveredOn: assistant.deliveredOn,
        ...("dispatchToken" in assistant && {
          dispatchToken: assistant.dispatchToken,
        }),
        lines: assistant.lines.map(({ lineId, recommended }) => ({
          lineId,
          quantity: recommended,
        })),
      };
      const preview = salesDeliveryPreviewView.parse(
        await okay(request("POST", assistantPath + "/preview", input)),
      );
      expect(
        Object.fromEntries(preview.lines.map((line) => [line.lineId, line])),
      ).toMatchObject({
        [goods!]: { quantity: 10, additionalReservation: 0 },
        [charge!]: { quantity: 1, additionalReservation: 0 },
      });
      const booked = await okay<{
        lines: { lineId: string; quantity: number }[];
      }>(
        request("POST", assistantPath + "/book", {
          ...input,
          externalKey: randomUUID(),
          approvalHash: preview.approvalHash,
          confirmed: true,
        }),
      );
      expect(
        Object.fromEntries(
          booked.lines.map(({ lineId, quantity }) => [lineId, quantity]),
        ),
      ).toEqual({
        [goods!]: 10,
        [charge!]: 1,
      });
    },
  );

  it("limits the dispatch assistant to reserved quantities and resumes only the active pick", async () => {
    const { path, orderId, itemId } = await release(6);
    const assistantPath = `/orders/${orderId}/dispatch-delivery-assistant`;
    const detail = async () => salesDispatchDetail.parse(
      await okay(request("GET", `/dispatch-workspace/${orderId}`)),
    );
    expect((await detail()).row.status).toBe("blocked");
    const blocked = await request("GET", assistantPath);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toMatchObject({
      error: { code: "PARTIAL_DELIVERY_DISABLED" },
    });
    await okay(policy(path, 0, true));
    await postReceipt(itemId, 4);

    const legacy = salesDeliveryAssistantView.parse(
      await okay(request("GET", `/orders/${orderId}/delivery-assistant`)),
    );
    expect(legacy.lines[0]).toMatchObject({ recommended: 10 });
    const dispatch = salesDispatchDeliveryAssistantView.parse(
      await okay(request("GET", assistantPath)),
    );
    expect(dispatch.lines[0]).toMatchObject({ recommended: 6 });
    expect(await detail()).toMatchObject({
      canBookDelivery: true,
      row: { status: "partial", readiness: "partial" },
      lines: [{ outstanding: 10, reserved: 6, ready: 6 }],
    });
    const { lineId } = dispatch.lines[0]!;
    const input = {
      deliveredOn: dispatch.deliveredOn,
      dispatchToken: dispatch.dispatchToken,
      lines: [{ lineId, quantity: 6 }],
    };
    const excess = await request("POST", assistantPath + "/preview", {
      ...input,
      lines: [{ lineId, quantity: 7 }],
    });
    expect(excess.statusCode).toBe(409);
    expect(excess.json()).toMatchObject({
      error: { code: "DISPATCH_SELECTION_INVALID" },
    });
    const preview = salesDeliveryPreviewView.parse(
      await okay(request("POST", assistantPath + "/preview", input)),
    );
    await okay(claim(path, (await read(path)).readinessToken!));

    const outdated = await request("POST", assistantPath + "/book", {
      ...input,
      approvalHash: preview.approvalHash,
      externalKey: randomUUID(),
      confirmed: true,
    });
    expect(outdated.statusCode).toBe(409);
    expect(outdated.json()).toMatchObject({
      error: { code: "SHIPPING_READINESS_STALE" },
    });

    const picked = salesDispatchDeliveryAssistantView.parse(
      await okay(request("GET", assistantPath)),
    );
    expect(picked.activePick).toBe(true);
    expect(await detail()).toMatchObject({
      pickId: expect.any(String),
      canBookDelivery: true,
      row: { status: "processing", activePick: true },
      lines: [{ picked: 6 }],
    });
    const batch = salesDispatchEligibility.parse(await okay(request(
      "POST", "/dispatch-workspace/eligibility", { orderIds: [orderId] },
    )));
    expect(batch.items).toMatchObject([{ orderId, action: "continue-pick" }]);
    expect(picked.lines[0]).toMatchObject({ lineId, recommended: 6 });
    const pickedInput = { ...input, dispatchToken: picked.dispatchToken };
    const reduced = await request("POST", assistantPath + "/preview", {
      ...pickedInput,
      lines: [{ lineId, quantity: 5 }],
    });
    expect(reduced.statusCode).toBe(409);
    expect(reduced.json()).toMatchObject({
      error: { code: "ORDER_PICK_DELIVERY_MISMATCH" },
    });
    const methodOverride = await request("POST", assistantPath + "/preview", {
      ...pickedInput,
      shippingMethodId: pricedShippingMethodId,
    });
    expect(methodOverride.statusCode).toBe(409);
    expect(methodOverride.json()).toMatchObject({
      error: { code: "ORDER_PICK_HEADER_LOCKED" },
    });

    const ready = salesDeliveryPreviewView.parse(
      await okay(request("POST", assistantPath + "/preview", pickedInput)),
    );
    const booking = {
      ...pickedInput,
      approvalHash: ready.approvalHash,
      externalKey: randomUUID(),
      confirmed: true,
    };
    const receipts = await Promise.all([
      okay(request("POST", assistantPath + "/book", booking)),
      okay(request("POST", assistantPath + "/book", booking)),
    ]);
    expect(receipts[0]).toEqual(receipts[1]);
    expect(receipts[0]).toMatchObject({ lines: [{ lineId, quantity: 6 }] });
    expect(await read(path)).toMatchObject({
      state: "blocked",
      lines: [{ outstanding: 4, reserved: 0, ready: 0 }],
    });
    expect(await detail()).toMatchObject({
      row: { status: "processing", readiness: "blocked", shipmentState: "pending" },
      lines: [{ outstanding: 4, delivered: 6, shipped: 0 }],
    });
    await fixture.run(async (tx) => {
      expect(await tx.financeDelivery.count({ where: { orderId } })).toBe(1);
      expect(
        await tx.financeStockItem.findUniqueOrThrow({ where: { id: itemId } }),
      ).toMatchObject({ onHand: 4, reserved: 0 });
    });
  });

  it("requires a complete dispatch selection when the order disallows partial deliveries", async () => {
    const { orderId } = await release(10);
    const assistantPath = `/orders/${orderId}/dispatch-delivery-assistant`;
    const dispatch = salesDispatchDeliveryAssistantView.parse(
      await okay(request("GET", assistantPath)),
    );
    const { lineId } = dispatch.lines[0]!;
    const result = await request("POST", assistantPath + "/preview", {
      deliveredOn: dispatch.deliveredOn,
      dispatchToken: dispatch.dispatchToken,
      lines: [{ lineId, quantity: 9 }],
    });
    expect(result.statusCode).toBe(409);
    expect(result.json()).toMatchObject({
      error: { code: "PARTIAL_DELIVERY_DISABLED" },
    });
    const full = {
      deliveredOn: dispatch.deliveredOn,
      dispatchToken: dispatch.dispatchToken,
      lines: [{ lineId, quantity: 10 }],
    };
    const unavailableMethod = await request(
      "POST",
      assistantPath + "/preview",
      {
        ...full,
        shippingMethodId: randomUUID(),
      },
    );
    expect(unavailableMethod.statusCode).toBe(409);
    expect(unavailableMethod.json()).toMatchObject({
      error: { code: "SHIPPING_METHOD_UNAVAILABLE" },
    });
    const override = { ...full, shippingMethodId: pricedShippingMethodId };
    const preview = salesDeliveryPreviewView.parse(
      await okay(request("POST", assistantPath + "/preview", override)),
    );
    expect(preview.shippingMethod?.id).toBe(pricedShippingMethodId);
    const changed = await request("POST", assistantPath + "/book", {
      ...full,
      approvalHash: preview.approvalHash,
      externalKey: randomUUID(),
      confirmed: true,
    });
    expect(changed.statusCode).toBe(409);
    expect(changed.json()).toMatchObject({
      error: { code: "DELIVERY_PREVIEW_CHANGED" },
    });
    expect(
      (await request("GET", assistantPath, undefined, "viewer")).statusCode,
    ).toBe(403);
  });

  it("keeps the order released, projects reserved partial quantities only with consent and guards the native handoff", async () => {
    const { path, orderId, itemId } = await release(6);
    const initial = await read(path);
    expect(initial).toMatchObject({
      state: "blocked", partialDeliveryAllowed: false, policyVersion: 0,
      reasons: ["PARTIAL_DELIVERY_DISABLED"],
      lines: [{ outstanding: 10, reserved: 6, ready: 0 }],
    });
    expect(initial.readinessToken).toBeUndefined();
    expect((await queue()).map((item) => item.orderId)).not.toContain(orderId);
    expect(await queue(true)).toContainEqual(initial);

    expect(await okay(policy(path, 0, true))).toEqual({
      partialDeliveryAllowed: true, policyVersion: 1,
    });
    const partial = await read(path);
    expect(partial).toMatchObject({
      state: "ready", partialDeliveryAllowed: true, reasons: [],
      orderVersion: initial.orderVersion, orderRevision: initial.orderRevision,
      lines: [{ outstanding: 10, reserved: 6, ready: 6 }],
      readinessToken: expect.any(String),
    });
    expect(await queue()).toContainEqual(partial);

    expect(await okay(policy(path, 0, true))).toEqual({
      partialDeliveryAllowed: true, policyVersion: 1,
    });
    await okay(policy(path, 1, false));
    const stale = await claim(path, partial.readinessToken!);
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json()).toMatchObject({ error: { code: "SHIPPING_READINESS_STALE" } });

    await okay(policy(path, 2, true));
    const current = await read(path);
    expect(current.readinessToken).not.toEqual(partial.readinessToken);
    const claimId = randomUUID();
    const [confirmation, replay] = await Promise.all([
      okay(claim(path, current.readinessToken!, claimId)),
      okay(claim(path, current.readinessToken!, claimId)),
    ]);
    expect(confirmation).toEqual(replay);
    const lineId = current.lines[0]!.lineId;
    expect(confirmation).toMatchObject({
      plan: { lines: [{ lineId, quantity: "6" }] },
    });
    expect(await okay(request("GET", `/orders/${orderId}/pick-list/active`)))
      .toMatchObject({ active: { lines: [{ lineId, quantity: 6 }] } });
    expect(await read(path)).toMatchObject({
      state: "picking", reasons: ["PICK_IN_PROGRESS"],
      lines: [{ outstanding: 10, reserved: 6, ready: 0 }],
    });
    const duplicate = await claim(path, current.readinessToken!);
    expect(duplicate.statusCode, duplicate.body).toBe(409);
    const lockedPolicy = await policy(path, 3, false);
    expect(lockedPolicy.statusCode, lockedPolicy.body).toBe(409);
    expect((await queue()).map((item) => item.orderId)).not.toContain(orderId);
    const released = await okay(request("GET", `/orders/${orderId}`));
    expect(released).toMatchObject({ status: "open" });
    await fixture.run(async (tx) => {
      expect(await tx.salesPickConfirmation.count({ where: { orderId } })).toBe(1);
      expect(await tx.financeStockItem.findUniqueOrThrow({ where: { id: itemId } }))
        .toMatchObject({ onHand: 6, reserved: 6 });
    });

    await okay(request("POST", `/orders/${orderId}/deliver`, {
      externalKey: randomUUID(),
      deliveredOn: new Date().toISOString().slice(0, 10),
      lines: [{ lineId, quantity: 6 }],
    }));
    expect(await read(path)).toMatchObject({
      state: "blocked", reasons: ["NO_RESERVATIONS"],
      lines: [{ lineId, outstanding: 4, reserved: 0, ready: 0 }],
    });
    vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "true");
    try {
      await postReceipt(itemId, 4);
    } finally {
      vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "false");
    }
    expect(await read(path)).toMatchObject({
      state: "ready", lines: [{ lineId, outstanding: 4, reserved: 4, ready: 4 }],
    });
  });

  it("runs the confirmed order workflow across Sales, Commerce, Inventory and fulfillment", async () => {
    const itemId = await stock(6);
    const draft = { ...orderDraft(itemId), promisedDeliveryOn: "2027-02-01" };
    const saved = await okay<SalesOrderDraftView>(request("POST", "/order-drafts", draft));
    const orderPath = `/orders/${saved.id}`;
    const readinessPath = orderPath + "/shipping-readiness";
    const ledger = () => fixture.run((tx) => tx.financeStockItem.findUniqueOrThrow({
      where: { id: itemId }, select: { onHand: true, reserved: true },
    }));
    expect(saved.status).toBe("draft");
    expect(await ledger()).toEqual({ onHand: 6, reserved: 0 });
    expect(await read(readinessPath)).toMatchObject({
      state: "not_applicable", reasons: ["ORDER_NOT_RELEASED"],
    });
    const releaseInput = {
      requestId: randomUUID(), draftId: saved.id,
      patch: { expectedVersion: saved.version, promisedDeliveryOn: draft.promisedDeliveryOn },
    };
    const releaseRequest = () => request("POST", "/order-drafts/save-and-release", releaseInput);
    expect(await okay(releaseRequest())).toEqual({ id: saved.id });
    expect(await okay(releaseRequest())).toEqual({ id: saved.id });
    const initial = await read(readinessPath);
    expect(initial).toMatchObject({
      state: "blocked", reasons: ["PARTIAL_DELIVERY_DISABLED"],
      lines: [{ outstanding: 10, reserved: 6, ready: 0 }],
    });
    const lineId = initial.lines[0]!.lineId;
    const issueConfirmation = (expectedRevision: number) =>
      okay<{ id: string; orderRevision: number; snapshot: unknown }>(request(
        "POST", orderPath + "/confirmations",
        { expectedRevision, issuerReleaseId, confirmed: true },
      ));
    const originalConfirmation = await issueConfirmation(initial.orderRevision!);
    const originalPdf = () =>
      request("GET", `/order-confirmations/${originalConfirmation.id}/pdf`);
    const original = await originalPdf();
    expect(original.statusCode, original.body).toBe(200);

    const amend = (expectedVersion: number, patch: object) =>
      request("POST", orderPath + "/revisions/save", {
        expectedVersion, externalKey: randomUUID(), ...patch,
      });
    await okay(amend(initial.orderVersion, { lines: [{ lineId, openQuantity: 5 }] }));
    expect(await ledger()).toEqual({ onHand: 6, reserved: 5 });

    const source = {
      shopId: randomUUID(), channelId: randomUUID(), orderId: "E2E-ORD-1", revision: "1",
    };
    const { id: _draftId, ...mapped } = orderDraft(itemId);
    const imported = {
      source,
      draft: {
        ...mapped,
        promisedDeliveryOn: "2027-03-01",
        lines: [{ ...mapped.lines[0]!, quantity: 2 }],
      },
    };
    const authority = vi.spyOn(contributions, "registeredCommerceSalesOrderImport")
      .mockReturnValue(async (_tx, scope, input) =>
        scope.projectId === fixture.projectId &&
        scope.userId === fixture.people.owner!.id &&
        input.source.shopId === source.shopId &&
        input.source.channelId === source.channelId
          ? { autoRelease: true, inventoryAuthority: "orbit" }
          : null);
    try {
      const shopOrder = await autoReleaseImportedCommerceOrder(fixture.scope(), imported);
      const shopPath = `/orders/${shopOrder.orderId}/shipping-readiness`;
      expect(await read(shopPath)).toMatchObject({
        state: "blocked", lines: [{ outstanding: 2, reserved: 1, ready: 0 }],
      });
      const reduced = await read(readinessPath);
      expect(await okay(amend(reduced.orderVersion, {
        lines: [{ lineId, openQuantity: 9, unitNet: "25.00" }],
        shippingAddress: {
          street: "Updated Dock 9", postalCode: "20095", city: "Hamburg", countryCode: "DE",
        },
      }))).toMatchObject({ afterTotals: { net: "225.00", tax: "42.75", gross: "267.75" } });
      await okay(policy(readinessPath, 0, true));
      const beforeReceipt = await read(readinessPath);
      expect(beforeReceipt).toMatchObject({
        state: "ready", lines: [{ outstanding: 9, reserved: 5, ready: 5 }],
      });
      const updatedConfirmation = await issueConfirmation(beforeReceipt.orderRevision!);
      expect(updatedConfirmation.id).not.toBe(originalConfirmation.id);
      expect((await originalPdf()).rawPayload.equals(original.rawPayload)).toBe(true);

      vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "true");
      await postReceipt(itemId, 1);
      const ready = await read(readinessPath);
      expect(ready).toMatchObject({
        state: "ready", lines: [{ outstanding: 9, reserved: 6, ready: 6 }],
      });
      expect((await queue()).map(({ orderId }) => orderId)).toContain(saved.id);
      expect(await read(shopPath)).toMatchObject({
        state: "blocked", lines: [{ outstanding: 2, reserved: 1, ready: 0 }],
      });
      const stale = await claim(readinessPath, beforeReceipt.readinessToken!);
      expect(stale.statusCode, stale.body).toBe(409);
      expect(stale.json()).toMatchObject({ error: { code: "SHIPPING_READINESS_STALE" } });

      await okay(claim(readinessPath, ready.readinessToken!));
      const locked = await amend(ready.orderVersion, {
        lines: [{ lineId, openQuantity: 5 }],
      });
      expect(locked.statusCode, locked.body).toBe(409);
      expect(locked.json()).toMatchObject({ error: { code: "ORDER_PICK_LINE_LOCKED" } });
      expect(await read(readinessPath)).toMatchObject({ state: "picking" });

      const deliveredOn = new Date().toISOString().slice(0, 10);
      const deliver = (quantity: number) => okay<{ id: string }>(request("POST", orderPath + "/deliver", {
        externalKey: randomUUID(), deliveredOn, lines: [{ lineId, quantity }],
      }));
      const booked = await deliver(6);
      expect(await read(readinessPath)).toMatchObject({
        state: "blocked", reasons: ["NO_RESERVATIONS"],
        lines: [{ outstanding: 3, reserved: 0, ready: 0 }],
      });
      await postReceipt(itemId, 3);
      const remainder = await read(readinessPath);
      expect(remainder).toMatchObject({
        state: "ready", lines: [{ outstanding: 3, reserved: 3, ready: 3 }],
      });
      await okay(claim(readinessPath, remainder.readinessToken!));
      await deliver(3);
      expect(await read(readinessPath)).toMatchObject({ state: "not_applicable" });

      const invoice = await okay<{ snapshot: unknown }>(request(
        "POST", `/deliveries/${booked.id}/issue`,
        { issuerReleaseId, issueDate: deliveredOn, dueDate: deliveredOn, confirmed: true },
      ));
      expect(invoice.snapshot).toMatchObject({
        lines: [{ lineId, quantity: 6, unitNet: "25.00" }], total: "178.50",
      });
      expect(await ledger()).toEqual({ onHand: 1, reserved: 1 });
      await postReceipt(itemId, 1);
      expect(await read(shopPath)).toMatchObject({
        state: "ready", lines: [{ outstanding: 2, reserved: 2, ready: 2 }],
      });
      expect(await autoReleaseImportedCommerceOrder(fixture.scope(), imported)).toEqual(shopOrder);
      expect(await ledger()).toEqual({ onHand: 2, reserved: 2 });
    } finally {
      vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "false");
      authority.mockRestore();
    }
  });

  it("reports missing shipping prerequisites and never offers unreserved stock", async () => {
    const missingMethod = await release(10, { withMethod: false });
    const withoutMethod = await read(missingMethod.path);
    expect(withoutMethod).toMatchObject({
      state: "blocked", reasons: expect.arrayContaining(["SHIPPING_METHOD_REQUIRED"]),
      lines: [{ outstanding: 10, reserved: 10, ready: 0 }],
    });
    const missingAddress = await release(10, { withAddress: false });
    expect(await read(missingAddress.path)).toMatchObject({
      state: "blocked", reasons: expect.arrayContaining(["SHIPPING_ADDRESS_REQUIRED"]),
      lines: [{ outstanding: 10, reserved: 10, ready: 0 }],
    });
    const unreserved = await release(0);
    await postReceipt(unreserved.itemId, 20);
    const withoutReservation = await read(unreserved.path);
    expect(withoutReservation).toMatchObject({
      state: "blocked", reasons: expect.arrayContaining(["NO_RESERVATIONS"]),
      lines: [{ outstanding: 10, reserved: 0, ready: 0 }],
    });
    const full = await release(10);
    expect(await read(full.path)).toMatchObject({
      state: "ready", partialDeliveryAllowed: false,
      lines: [{ outstanding: 10, reserved: 10, ready: 10 }],
    });
  });

  it("keeps order-specific reads, policy writes, and pick claims scoped to existing access", async () => {
    const { path } = await release(10);
    const { readinessToken } = await read(path);
    expect(await okay(request("GET", path, undefined, "editor"))).toMatchObject({
      state: "blocked", reasons: ["INVENTORY_UNAVAILABLE"],
      lines: [{ outstanding: 10, reserved: 10, ready: 0 }],
    });
    const unavailableInventory = await request("POST", path + "/confirm-pick", {
      requestId: randomUUID(), readinessToken,
    }, "editor");
    expect(unavailableInventory.statusCode, unavailableInventory.body).toBe(404);
    expect(unavailableInventory.json()).toMatchObject({ error: { code: "MODULE_NOT_AVAILABLE" } });
    expect((await request("GET", path, undefined, "viewer")).statusCode).toBe(403);
    expect((await request("PUT", path + "/policy", {
      expectedPolicyVersion: 0, partialDeliveryAllowed: true,
    }, "viewer")).statusCode).toBe(403);
    expect((await request("POST", path + "/confirm-pick", {
      requestId: randomUUID(), readinessToken,
    }, "viewer")).statusCode).toBe(403);
    expect((await request("GET", path, undefined, "outsider")).statusCode).toBe(404);
    expect((await request("GET", path, undefined, "owner", fixture.otherProjectId)).statusCode).toBe(404);
  });

  async function requireTransport(itemId: string) {
    await fixture.run(async (tx, scope) => {
      const item = await tx.financeStockItem.findUniqueOrThrow({ where: { id: itemId } });
      const article = await tx.inventoryArticle.findUniqueOrThrow({ where: { id: item.articleId } });
      await saveTechnicalSafety(tx, scope, article.id, {
        version: article.version,
        data: {
          ...emptyTechnicalData,
          transport: {
            state: "applicable", reason: "Synthetic dispatch transport review",
            requireForDispatch: true, declarations: [],
          },
        },
      });
    });
  }

  it("requires dispatch transport context while preserving the native internal pick preview", async () => {
    const { path, orderId, itemId } = await release(10);
    const before = await read(path);
    expect(before.state).toBe("ready");
    await requireTransport(itemId);
    expect(await read(path)).toMatchObject({
      state: "blocked", reasons: ["TRANSPORT_CONTEXT_REQUIRED"],
      lines: [{ outstanding: 10, reserved: 10, ready: 0 }],
    });
    expect((await claim(path, before.readinessToken!)).statusCode).toBe(409);
    await okay(request("POST", `/orders/${orderId}/pick-list/preview`, {}));
  });

  it("offers only eligible lines from a mixed shipment when partial delivery is explicitly allowed", async () => {
    const standardItemId = await stock(10);
    const restrictedItemId = await stock(10);
    const draft = orderDraft(standardItemId);
    const { id } = await okay<{ id: string }>(request("POST", "/order-drafts/save-and-release", {
      requestId: randomUUID(),
      draft: {
        ...draft,
        lines: [...draft.lines, { ...draft.lines[0]!, id: randomUUID(), itemId: restrictedItemId }],
      },
    }));
    const path = `/orders/${id}/shipping-readiness`;
    const initial = await read(path);
    expect(initial.state).toBe("ready");
    expect(initial.lines.map(({ ready }) => ready)).toEqual([10, 10]);
    await requireTransport(restrictedItemId);
    expect(await read(path)).toMatchObject({
      state: "blocked", reasons: ["TRANSPORT_CONTEXT_REQUIRED"],
      lines: [{ reserved: 10, ready: 0 }, { reserved: 10, ready: 0 }],
    });
    await okay(policy(path, 0, true));
    const partial = await read(path);
    expect(partial).toMatchObject({
      state: "ready", reasons: ["TRANSPORT_CONTEXT_REQUIRED"],
      lines: [{ reserved: 10, ready: 10 }, { reserved: 10, ready: 0 }],
    });
    expect(await queue()).toContainEqual(partial);
    expect(await okay(claim(path, partial.readinessToken!))).toMatchObject({
      plan: { lines: [{ lineId: initial.lines[0]!.lineId, quantity: "10" }] },
    });
  });

  it("rechecks the configured shipping method before confirming an otherwise ready order", async () => {
    const { path } = await release(10);
    const before = await read(path);
    expect(before.state).toBe("ready");
    await fixture.run((tx) => tx.logisticsShippingMethod.update({
      where: { id: shippingMethodId },
      data: { active: false, version: { increment: 1 } },
    }));
    expect(await read(path)).toMatchObject({
      state: "blocked", reasons: ["SHIPPING_METHOD_UNAVAILABLE"],
      lines: [{ outstanding: 10, reserved: 10, ready: 0 }],
    });
    const outdated = await claim(path, before.readinessToken!);
    expect(outdated.statusCode, outdated.body).toBe(409);
    expect(outdated.json()).toMatchObject({ error: { code: "SHIPPING_READINESS_STALE" } });
  });
});
