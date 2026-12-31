import { execFileSync } from "node:child_process";
import type { PackAction } from "../../../packages/schemas/src/packtisch.ts";
import { changeTrackingPolicy, readTrackingPolicy } from "../src/modules/inventory/tracking-policy.ts";
import { postTrackedMovement } from "../src/modules/inventory/tracked-movements.ts";
import { salesPickListPreviewView } from "../../../packages/schemas/src/sales-pick-list.ts";
import { claimPackBarcode, mutatePackSession, packOrderDetails, packQueue, packRecoveries, readPackSession, resolvePackSession } from "../src/modules/packtisch/sessions.ts";
import { listPackStations, type StationBinding } from "../src/modules/packtisch/stations.ts";
import { handoverPackShipment, packShipmentStatus, preparePackShipment } from "../src/modules/packtisch/shipping.ts";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
import { assignShippingProfile, createShippingProfile, publishShippingProfile } from "../src/modules/logistics/shipping-profiles.ts";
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
  let clientOctet = 30;
  beforeEach(() => {
    clientOctet += 1;
  });


  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_FINANCE: "true",
      ORBIT_SALES: "true",
      ORBIT_INVENTORY: "true",
      ORBIT_LOGISTICS: "true",
      ORBIT_FILES: "true",
      FILES_BACKEND: "database",
      FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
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
            legalName: "Synthetic dispatch issuer", vatId: "DE123456789",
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
      remoteAddress: `198.18.96.${clientOctet}`,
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
    { withMethod = true, withAddress = true, promisedDeliveryOn = undefined as string | undefined } = {},
  ) {
    return {
      id: randomUUID(),
      customerId,
      ...(promisedDeliveryOn && { promisedDeliveryOn }),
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

  it("requires Sales price approval for a manual freight amount", async () => {
    const draft = orderDraft(await stock(0));
    const response = await request("POST", "/order-drafts", {
      ...draft,
      terms: {
        ...draft.terms,
        freight: { manualPrice: {
          amount: "20.00", currency: "EUR", basis: "net", reason: "Synthetic agreement",
        } },
      },
    }, "editor");
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "ORDER_PRICE_OVERRIDE_FORBIDDEN" } });
  });

  async function mixedFreightStock() {
    const itemIds = [await stock(2), await stock(2)];
    await fixture.run(async (tx, scope) => {
      const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
      for (const [index, points] of [1900, 700].entries()) {
        const { articleId } = await tx.financeStockItem.findUniqueOrThrow({ where: { id: itemIds[index]! } });
        const { id } = await tx.erpTaxClass.create({ data: {
          ...tenant, id: randomUUID(), code: `FRT-${points}-${randomUUID().slice(0, 8).toUpperCase()}`, name: `Synthetic ${points}`,
        } });
        await tx.erpTaxClassRate.create({ data: {
          ...tenant, id: randomUUID(), taxClassId: id, countryCode: "DE",
          basisPoints: points, effectiveFrom: new Date("2020-01-01"),
        } });
        await tx.inventoryArticle.update({ where: { id: articleId! }, data: { taxClassId: id } });
      }
    });
    return itemIds;
  }

  async function releaseMixedFreightOrder() {
    const itemIds = await mixedFreightStock();
    const first = orderDraft(itemIds[0]!);
    const second = orderDraft(itemIds[1]!);
    const draft = await okay<SalesOrderDraftView>(request("POST", "/order-drafts", {
      ...first,
      terms: {
        ...first.terms,
        freight: { packageCount: 2, manualPrice: {
          amount: "20.00", currency: "EUR", basis: "net", reason: "Synthetic agreement",
        } },
      },
      lines: [first.lines[0]!, second.lines[0]!].map((line) => ({ ...line, quantity: 2, unitNet: "50.00" })),
    }));
    expect(draft.amounts.shipping).toEqual({ net: "20.00", tax: "2.60", gross: "22.60" });
    expect(draft.shippingAgreement?.packageCount).toBe(2);
    const released = await okay<{ id: string }>(request("POST", "/order-drafts/save-and-release", {
      draftId: draft.id, requestId: randomUUID(), patch: { expectedVersion: draft.version },
    }));
    const record = salesRecordView.parse(await okay(request("GET", `/records/order/${released.id}`)));
    return { released, record };
  }

  it("previews automatic and free offer freight without creating an offer or replacing the saved agreement", async () => {
    const items = await mixedFreightStock();
    const revision = await fixture.run(async (tx, scope) => {
      const profile = await createShippingProfile(tx, scope, {
        code: "OFFER-FREIGHT", purpose: "customer",
        draft: { name: "Synthetic customer tariff", basis: "net", rules: [
          { code: "BASE", name: "Parcel tariff", zoneId: null, enabled: true, priority: 1,
            conditions: {}, effect: { kind: "base", amount: "20.00", currency: "EUR" } },
        ] },
      });
      const published = await publishShippingProfile(tx, scope, profile.id, {
        version: profile.version, validUntil: null, enabled: true,
      });
      await assignShippingProfile(tx, scope, { methodId: pricedShippingMethodId, profileId: profile.id, purpose: "customer", channelId: null });
      return published.id;
    });
    try {
      const offer = {
        customerId, lifecycle: "draft", externalKey: randomUUID(), revision: 1,
        deliverySelection: { shippingMethodId: pricedShippingMethodId },
        snapshot: {
          ...fixture.offerInput.snapshot,
          lines: items.map((itemId) => ({
            ...orderDraft(itemId).lines[0], quantity: 2, unitNet: "50.00",
          })),
        },
      };
      const count = () => fixture.run((tx) => tx.financeSaleOffer.count({ where: { externalKey: offer.externalKey } }));
      expect(await okay(request("POST", "/offers/freight-preview", offer))).toMatchObject({
        amounts: { net: "20.00", tax: "2.60", gross: "22.60" },
        agreement: { revisionId: revision, calculation: { quote: { parts: [{ name: "Parcel tariff", amount: "20.00" }] } } },
      });
      const free = { ...offer, freightTerms: { manualPrice: {
        amount: "0", currency: "EUR", basis: "net", reason: "Synthetic free freight",
      } } };
      expect((await request("POST", "/offers/freight-preview", free, "editor")).statusCode).toBe(403);
      expect(await okay(request("POST", "/offers/freight-preview", free))).toMatchObject({
        amounts: { net: "0.00", tax: "0.00", gross: "0.00" },
        agreement: { source: "manual", reason: "Synthetic free freight" },
      });
      expect(await count()).toBe(0);
      const saved = await okay<{ id: string }>(request("POST", "/offers", free));
      expect((await request("POST", "/offers", offer)).statusCode).toBe(409);
      expect(await okay(request("GET", "/offers/" + saved.id))).toMatchObject({
        snapshot: { shippingAgreement: { source: "manual", reason: "Synthetic free freight" } },
      });
    } finally {
      await fixture.run((tx, scope) =>
        assignShippingProfile(tx, scope, { methodId: pricedShippingMethodId, profileId: null, purpose: "customer", channelId: null }));
    }
  });

  it("previews and approves revised mixed freight against the exact terms", async () => {
    const { released, record } = await releaseMixedFreightOrder();
    const orderPath = `/orders/${released.id}/revisions`;
    const draft = {
      expectedVersion: record.orderVersion, externalKey: randomUUID(), lines: [],
      reason: "Synthetic change after customer approval",
      freightTerms: { manualPrice: { amount: "10.00", currency: "EUR", basis: "net", reason: "Synthetic agreed concession" } },
    };
    const approved = await okay<{ approvalHash: string }>(request("POST", orderPath + "/freight-preview", draft));
    expect(approved).toMatchObject({
      beforeFreight: { net: "20.00", gross: "22.60" },
      freight: { amounts: { net: "10.00", gross: "11.30" } },
      openFreight: expect.arrayContaining([
        { taxBasisPoints: 1900, amount: "5.00" }, { taxBasisPoints: 700, amount: "5.00" },
      ]),
    });
    const readOrder = () => okay(request("GET", `/records/order/${released.id}`));
    expect(await readOrder()).toEqual(record);
    const changed = { ...draft, reason: "Changed after review", freightApprovalHash: approved.approvalHash };
    expect((await request("POST", orderPath + "/save", changed)).statusCode).toBe(409);
    expect(await readOrder()).toEqual(record);
    const command = { ...draft, freightApprovalHash: approved.approvalHash };
    const saved = await okay(request("POST", orderPath + "/save", command));
    expect(await okay(request("POST", orderPath + "/save", command))).toEqual(saved);
    expect(await readOrder()).toMatchObject({ customerFreight: { amounts: { net: "10.00", gross: "11.30" } } });
  });

  it("pauses new freight writes while keeping existing agreements readable", async () => {
    const { released, record } = await releaseMixedFreightOrder();
    const path = `/orders/${released.id}/revisions`;
    const draft = {
      expectedVersion: record.orderVersion, externalKey: randomUUID(), lines: [],
      reason: "Synthetic approved amendment",
      freightTerms: { manualPrice: { amount: "8.00", currency: "EUR", basis: "net", reason: "Synthetic customer agreement" } },
    };
    vi.stubEnv("ORBIT_SALES_FREIGHT_CHANGES_PAUSED", "true");
    try {
      for (const endpoint of ["/freight-preview", "/save"]) {
        const denied = await request("POST", path + endpoint, draft);
        expect(denied.statusCode).toBe(409);
        expect(denied.json()).toMatchObject({ error: { code: "SALES_SHIPPING_CHANGES_PAUSED" } });
      }
      expect(await okay(request("GET", `/records/order/${released.id}`))).toEqual(record);
    } finally {
      vi.stubEnv("ORBIT_SALES_FREIGHT_CHANGES_PAUSED", "false");
    }
    expect(await okay(request("POST", path + "/freight-preview", draft))).toMatchObject({
      freight: { amounts: { net: "8.00", gross: "9.04" } },
    });
  });

  it("binds mixed freight once per tax group across deliveries and concurrent issuance", async () => {
    const { released, record } = await releaseMixedFreightOrder();
    const path = `/orders/${released.id}`;
    const [normal, reduced] = record.lines.filter(({ shippingCharge }) => !shippingCharge);
    expect(record.lines.filter(({ shippingCharge }) => shippingCharge)).toHaveLength(2);
    expect(record.lines.filter(({ shippingCharge }) => shippingCharge).map(({ reserved }) => reserved)).toEqual([0, 0]);
    const deliveredOn = new Date().toISOString().slice(0, 10);
    const deliver = (lineId: string, quantity: number, externalKey = randomUUID()) =>
      okay<{ id: string; lines: { lineId: string; quantity: number }[] }>(request("POST", path + "/deliver", {
        externalKey, deliveredOn, lines: [{ lineId, quantity }],
      }));
    const key = randomUUID();
    const normalDelivery = await deliver(normal!.id!, 1, key);
    expect(normalDelivery.lines).toHaveLength(2);
    expect(await deliver(normal!.id!, 1, key)).toEqual(normalDelivery);
    const remainder = await deliver(normal!.id!, 1);
    expect(remainder.lines).toEqual([expect.objectContaining({ lineId: normal!.id, quantity: 1 })]);
    const reducedDelivery = await deliver(reduced!.id!, 1);
    expect(reducedDelivery.lines).toHaveLength(2);

    async function prepareInvoice(delivery: typeof normalDelivery) {
      const row = await okay<{ id: string; version: number }>(request("POST", "/invoice-drafts", {
        deliveryId: delivery.id, requestId: randomUUID(), currency: "EUR", lines: delivery.lines.filter(({ lineId }) => lineId === normal!.id || lineId === reduced!.id).map(
          ({ lineId, quantity }) => ({ lineId, quantity }),
        ),
      }));
      const base = `/invoice-drafts/${row.id}`;
      const input = { expectedVersion: row.version, issuerReleaseId, issueDate: deliveredOn, dueDate: deliveredOn };
      const { approvalHash } = await okay<{ approvalHash: string }>(request("POST", base + "/issue-preview", input));
      const body = { ...input, requestId: randomUUID(), approvalHash, confirmed: true };
      return () => request("POST", base + "/issue", body);
    }
    const normalIssue = await prepareInvoice(normalDelivery);
    const competingIssue = await prepareInvoice(normalDelivery);
    const race = await Promise.all([normalIssue(), competingIssue()]);
    expect(race.map(({ statusCode }) => statusCode).sort()).toEqual([200, 409]);
    const winner = race[0]!.statusCode === 200 ? normalIssue : competingIssue;
    const invoice = race.find(({ statusCode }) => statusCode === 200)!.json<{ id: string }>();
    expect((await okay<{ id: string }>(winner())).id).toBe(invoice.id);
    const snapshot = ({ id }: { id: string }) =>
      okay<{ snapshot: unknown }>(request("GET", `/invoices/${id}`));
    expect((await snapshot(invoice)).snapshot).toMatchObject({
      lines: expect.arrayContaining([expect.objectContaining({ unitNet: "10.00", taxBasisPoints: 1900 })]),
    });
    expect((await snapshot(await okay<{ id: string }>((await prepareInvoice(reducedDelivery))()))).snapshot).toMatchObject({
      lines: expect.arrayContaining([expect.objectContaining({ unitNet: "10.00", taxBasisPoints: 700 })]),
    });
    expect((await snapshot(await okay<{ id: string }>((await prepareInvoice(remainder))()))).snapshot).toMatchObject({ lines: [expect.objectContaining({ unitNet: "50.00" })] });
    const current = salesRecordView.parse(await okay(request("GET", `/records/order/${released.id}`)));
    const prohibited = await request("POST", path + "/revisions/freight-preview", {
      expectedVersion: current.orderVersion, externalKey: randomUUID(), lines: [], reason: "Synthetic late amendment",
      freightTerms: { manualPrice: { amount: "0", currency: "EUR", basis: "net", reason: "Synthetic free freight" } },
    });
    expect(prohibited.statusCode).toBe(409);
    expect(prohibited.json()).toMatchObject({ error: { code: "SALES_SHIPPING_CHANGE_REQUIRES_CORRECTION" } });
    await fixture.run(async (tx) => {
      const freightAllocations = await tx.salesInvoiceAllocation.findMany({
        where: { orderId: released.id, orderLineId: { in: record.lines.filter(({ shippingCharge }) => shippingCharge).map(({ id }) => id!) } },
      });
      expect(freightAllocations).toHaveLength(2);
    });
  });

  it.skipIf(!process.env.ORBIT_XRECHNUNG_JAVA || !process.env.ORBIT_XRECHNUNG_VALIDATOR_JAR || !process.env.ORBIT_XRECHNUNG_RULES_DIR)(
    "issues, corrects and archives the mixed German freight invoice through native Sales and KoSIT",
    async () => {
      const previousPilot = process.env.ORBIT_XRECHNUNG_PILOT_PROJECT_ID;
      vi.stubEnv("ORBIT_XRECHNUNG_PILOT_PROJECT_ID", fixture.projectId);
      try {
        const { released, record } = await releaseMixedFreightOrder();
        const lines = record.lines.filter(({ shippingCharge }) => !shippingCharge)
          .map(({ id }) => ({ lineId: id!, quantity: 2 }));
        const on = new Date().toISOString().slice(0, 10);
        const delivery = await okay<{ id: string }>(request("POST", `/orders/${released.id}/deliver`, {
          externalKey: randomUUID(), deliveredOn: on, lines,
        }));
        const draft = await okay<{ id: string; version: number }>(request("POST", "/invoice-drafts", {
          deliveryId: delivery.id, requestId: randomUUID(), currency: "EUR", lines,
        }));
        const issue = `/invoice-drafts/${draft.id}`;
        const fields = {
          expectedVersion: draft.version, issuerReleaseId, issueDate: on, dueDate: on,
          xrechnung: {
            buyerReference: "SYNTHETIC-MIXED-FREIGHT", issuerEmail: "issuer@example.invalid",
            buyerEmail: "buyer@example.invalid", issuerContactName: "Test desk",
            issuerContactPhone: "+49 30 555 0100", paymentIban: "DE79000000001234567890",
          },
        };
        const preview = await okay<{ approvalHash: string; totals: unknown }>(request("POST", issue + "/issue-preview", fields));
        expect(preview.totals).toMatchObject({ net: "220.00", tax: "28.60", gross: "248.60" });
        const invoice = await okay<{ id: string; number: string; sha256: string }>(request("POST", issue + "/issue", {
          ...fields, approvalHash: preview.approvalHash, confirmed: true, requestId: randomUUID(),
        }));
        const base = `/invoices/${invoice.id}`;
        const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
        const pdf = await request("GET", base + "/pdf");
        expect(pdf.statusCode, pdf.body).toBe(200);
        expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
        expect(sha256(pdf.rawPayload)).toBe(invoice.sha256);

        const revenue = await fixture.run((tx, scope) => tx.financeCategory.findFirstOrThrow({
          where: { workspaceId: scope.workspaceId, projectId: scope.projectId, kind: "income", name: "Revenue" },
          select: { id: true },
        }));
        const handoff = await okay<{ invoiceFinanceCategoryNeeds: { id: string }[] }>(
          request("GET", `/records/invoice/${invoice.id}`),
        );
        await okay(request("POST", base + "/accounting", {
          categories: Object.fromEntries(handoff.invoiceFinanceCategoryNeeds.map(({ id }) => [id, revenue.id])),
        }));
        const corrections = base + "/corrections";
        const context = await okay<{ lines: { positionId: string }[] }>(request("GET", corrections));
        expect(context.lines).toHaveLength(4);
        const proposal = {
          kind: "quantity", taxTreatment: "original_tax", issueDate: on,
          reason: "Synthetic partial goods and full freight correction",
          lines: context.lines.map(({ positionId }) => ({ positionId, quantity: "1" })),
        };
        const reviewed = await okay<{ approvalHash: string }>(request("POST", corrections + "/preview", proposal));
        expect(reviewed).toMatchObject({ netMicros: "120000000", taxMicros: "15600000", totalMicros: "135600000" });
        const correction = await okay<{ id: string }>(request("POST", corrections, {
          ...proposal, approvalHash: reviewed.approvalHash, confirmed: true, requestId: randomUUID(),
        }));

        for (const [kind, id, total] of [["invoice", invoice.id, "248.60"], ["correction", correction.id, "135.60"]]) {
          const document = `${base}/xrechnung/${kind}/${id}`;
          const archive = await okay<{ sha256: string }>(request("POST", document, {}));
          expect(archive).toMatchObject({ status: "valid", issues: [] });
          const xml = await request("GET", document + "/xml");
          expect(xml.statusCode, xml.body).toBe(200);
          expect(sha256(xml.rawPayload)).toBe(archive.sha256);
          expect(xml.body).toContain(`<cbc:PayableAmount currencyID="EUR">${total}</cbc:PayableAmount>`);
          expect(xml.body).toContain("<cbc:Percent>7</cbc:Percent>");
          expect(xml.body).toContain("<cbc:Percent>19</cbc:Percent>");
          if (kind === "correction") expect(xml.body).toContain(`<cbc:ID>${invoice.number}</cbc:ID>`);
        }
        expect((await request("GET", base + "/pdf")).rawPayload).toEqual(pdf.rawPayload);
        if (process.env.AP04_UX_ROLLBACK_ROOT) {
          const paths = [
            base + "/pdf",
            base + `/xrechnung/invoice/${invoice.id}/xml`,
            base + `/xrechnung/correction/${correction.id}/xml`,
            base + "/corrections",
          ];
          const expected = [];
          for (const path of paths) {
            const response = await request("GET", path);
            expect(response.statusCode).toBe(200);
            expected.push({ status: 200, sha256: sha256(response.rawPayload) });
          }
          const restored = execFileSync(process.execPath, ["--import", "tsx", "scripts/ap04-ux-rollback-probe.ts"], {
            encoding: "utf8", timeout: 30_000,
            input: JSON.stringify({ projectId: fixture.projectId, cookie: cookies.get("owner"), paths: paths.map(
              (path) => "/finance/sales" + path,
            ) }),
          });
          expect(JSON.parse(restored)).toEqual(expected);
        }
      } finally {
        vi.stubEnv("ORBIT_XRECHNUNG_PILOT_PROJECT_ID", previousPilot);
      }
    },
    60_000,
  );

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
  it("locks a routed partial pick across stations and Web, then books the accepted scans once", async () => {
    vi.stubEnv("ORBIT_PACKTISCH", "true");
    vi.stubEnv("ORBIT_INTERNAL_PACKTISCH_WORKSPACE_ID", fixture.workspaceId);
    await fixture.run((tx) => tx.logisticsShippingMethod.update({
      where: { id: shippingMethodId },
      data: { active: true, version: { increment: 1 } },
    }));
    const { path, orderId, itemId } = await release(6, { promisedDeliveryOn: "2027-01-15" });
    await okay(policy(path, 0, true));
    const pick = salesPickListPreviewView.parse(await okay(request("POST", `/orders/${orderId}/pick-list/preview`, {})));
    const warehouseId = pick.groups[0]!.warehouseId;
    const bindings = await fixture.run(async (tx, scope) => {
      const tenant = { projectId: scope.projectId, workspaceId: scope.workspaceId };
      await tx.projectModule.create({ data: {
        ...tenant, moduleId: "packtisch", moduleVersion: "1.0.0", enabled: true,
      } });
      const method = await tx.logisticsShippingMethod.update({
        where: { id: shippingMethodId }, data: { labelFormat: "pdf" },
      });
      await tx.logisticsCarrierAccount.update({
        where: { id: method.accountId! },
        data: { capabilities: { tracking: false, pdfLabel: true, insurance: false } },
      });
      await tx.packPilotRoute.create({ data: {
        ...tenant, id: randomUUID(), warehouseId, methodId: shippingMethodId, enabled: true,
      } });
      const makeStation = async (): Promise<StationBinding> => ({
        station: await tx.packWorkstation.create({ data: {
          ...tenant, id: randomUUID(), name: "Synthetic workstation", site: "Test", warehouseId, enabled: true,
        } }),
        deviceId: randomUUID(),
        role: "supervisor",
      });
      return [await makeStation(), await makeStation()] as const;
    });
    try {
      const barcode = `ORBIT:${orderId}`;
      await expect(fixture.run((tx, scope) => claimPackBarcode(tx, scope, bindings[0], barcode)))
        .rejects.toMatchObject({ code: "PACKTISCH_ORDER_NOT_READY" });
      const ready = await read(path);
      await okay(claim(path, ready.readinessToken!));
      const task = await fixture.run((tx) => tx.packTask.findFirstOrThrow({ where: { orderId } }));
      expect(task.status).toBe("ready");
      expect((await fixture.run(listPackStations)).held)
        .toContainEqual(expect.objectContaining({ id: task.id, status: "ready" }));
      const queue = await fixture.run((tx, s) => packQueue(tx, s, bindings[0], 20));
      expect(queue.items).toContainEqual(expect.objectContaining({
        id: task.id, promisedDeliveryOn: "2027-01-15", positionCount: 1,
      }));
      const orderRef = queue.items.find((row) => row.id === task.id)!.orderReference;
      expect((await fixture.run((tx, s) => packQueue(tx, s, bindings[0], 1, undefined, orderRef))).items)
        .toEqual([expect.objectContaining({ id: task.id, orderReference: orderRef })]);
      const [station, otherStation] = bindings;
      const preview = await fixture.run((tx, s) => packOrderDetails(tx, s, station, task.id));
      expect(preview.session).toBeNull();
      const opened = await fixture.run((tx, s) => claimPackBarcode(tx, s, station, barcode));
      const captured = await fixture.run((tx, s) => mutatePackSession(tx, s, station, opened.id, {
        type: "scan", requestId: randomUUID(), generation: opened.generation,
        revision: opened.revision, pieceId: opened.draft.activePiece,
        code: pick.groups[0]!.positions[0]!.sku,
      }));
      expect(captured.draft.pieces[0]!.positions[0]!.quantity).toBe("1");
      const abort = {
        type: "cancel" as const, confirmed: true as const, requestId: randomUUID(),
        revision: captured.revision, generation: captured.generation,
      };
      await expect(fixture.run((tx, s) => mutatePackSession(tx, s, otherStation, opened.id, abort)))
        .rejects.toMatchObject({ code: "NOT_FOUND" });
      const closed = await fixture.run((tx, s) => mutatePackSession(tx, s, station, opened.id, abort));
      expect(closed).toMatchObject({ status: "cancelled", deliveryId: null });
      expect(closed.draft.pieces[0]!.positions).toEqual([]);
      expect(await fixture.run((tx, s) => mutatePackSession(tx, s, station, opened.id, abort))).toEqual(closed);
      expect((await fixture.run((tx, s) => packQueue(tx, s, station, 20))).items)
        .toContainEqual(expect.objectContaining({ id: task.id }));

      const competing = await Promise.allSettled(bindings.map((binding) =>
        fixture.run((tx, scope) => claimPackBarcode(tx, scope, binding, barcode))));
      expect(competing.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      const winnerIndex = competing.findIndex((result) => result.status === "fulfilled");
      const result = competing[winnerIndex];
      if (!result || result.status !== "fulfilled") throw new Error("Missing claim");
      expect(result.value.id).not.toBe(opened.id);
      expect(result.value.draft.pieces[0]!.positions).toEqual([]);
      const keeper = bindings[winnerIndex]!;
      const other = bindings[1 - winnerIndex]!;
      const scan = {
        type: "scan" as const, requestId: randomUUID(), generation: result.value.generation,
        revision: result.value.revision, pieceId: result.value.draft.activePiece,
        code: pick.groups[0]!.positions[0]!.sku,
      };
      const scanned = await fixture.run((tx, s) => mutatePackSession(tx, s, keeper, result.value.id, scan));
      const replayed = await fixture.run((tx, s) => mutatePackSession(tx, s, keeper, result.value.id, scan));
      expect(scanned).toEqual(replayed);
      expect(scanned.draft.pieces[0]!.positions[0]!.quantity).toBe("1");
      expect((await fixture.run((tx, s) => readPackSession(tx, s, keeper, scanned.id, scan.requestId))).observation)
        .toEqual({ requestId: scan.requestId, outcome: "accepted" });
      const uncertain = { ...scan, requestId: randomUUID(), revision: scanned.revision };
      expect((await fixture.run((tx, s) => readPackSession(tx, s, keeper, scanned.id, uncertain.requestId))).observation)
        .toBeUndefined();
      await expect(fixture.run((tx, s) => readPackSession(
        tx, s, { ...keeper, deviceId: randomUUID() }, scanned.id, scan.requestId,
      ))).rejects.toMatchObject({ code: "NOT_FOUND" });
      const renewed = await fixture.run((tx, s) => mutatePackSession(tx, s, keeper, scanned.id, {
        type: "renew", requestId: randomUUID(), generation: scanned.generation, revision: scanned.revision,
      }));
      await expect(fixture.run((tx, s) => mutatePackSession(tx, s, keeper, scanned.id, uncertain)))
        .rejects.toMatchObject({ code: "PACKTISCH_REVISION_CHANGED" });
      expect(renewed.draft).toEqual(scanned.draft);
      await fixture.run((tx) => tx.packSession.update({
        where: { id: scanned.id }, data: { leaseUntil: new Date(0) },
      }));
      const lineId = ready.lines[0]!.lineId;
      const web = await request("POST", `/orders/${orderId}/deliver`, {
        externalKey: randomUUID(), deliveredOn: new Date().toISOString().slice(0, 10),
        lines: [{ lineId, quantity: 6 }],
      });
      expect(web.statusCode, web.body).toBe(409);
      expect(web.json()).toMatchObject({ error: { code: "PACKTISCH_BOOKING_HELD" } });
      const recovered = await fixture.run((tx, s) => packRecoveries(tx, s, other));
      expect(recovered.items).toContainEqual(expect.objectContaining({ id: scanned.id, status: "paused" }));
      expect((await fixture.run((tx, s) => packRecoveries(tx, s, { ...other, role: "operator" }))).items).toEqual([]);
      const takeover = await fixture.run((tx, s) => resolvePackSession(tx, s, other, scanned.id, {
        action: "takeover", reason: "Verified physical contents of the first parcel",
        requestId: randomUUID(), generation: renewed.generation, revision: renewed.revision,
      }));
      expect(takeover.generation).toBeGreaterThan(scanned.generation);
      await expect(fixture.run((tx, s) => mutatePackSession(tx, s, keeper, scanned.id, scan)))
        .rejects.toMatchObject({ code: "NOT_FOUND" });
      const counted = await fixture.run((tx, s) => mutatePackSession(tx, s, other, takeover.id, {
        type: "quantity", requestId: randomUUID(), generation: takeover.generation, revision: takeover.revision,
        pieceId: takeover.draft.activePiece, position: { lineId, itemId }, quantity: "6",
      }));
      await expect(fixture.run((tx, s) => mutatePackSession(tx, s, other, takeover.id, {
        type: "check", requestId: randomUUID(), generation: counted.generation, revision: counted.revision,
      }))).rejects.toMatchObject({ code: "PACKTISCH_PARCEL_INPUT_REQUIRED" });
      const measured = await fixture.run((tx, s) => mutatePackSession(tx, s, other, takeover.id, {
        type: "piece", requestId: randomUUID(), generation: counted.generation, revision: counted.revision,
        pieceId: counted.draft.activePiece, dimensionsMm: [200, 150, 100], weightG: 1000, packagingId: null,
      }));
      const checked = await fixture.run((tx, s) => mutatePackSession(tx, s, other, takeover.id, {
        type: "check", requestId: randomUUID(), generation: measured.generation, revision: measured.revision,
      }));
      const book = { type: "book" as const, requestId: randomUUID(), generation: checked.generation, revision: checked.revision };
      const first = await fixture.run((tx, s) => mutatePackSession(tx, s, other, takeover.id, book));
      const again = await fixture.run((tx, s) => mutatePackSession(tx, s, other, takeover.id, book));
      expect(first.deliveryId).toBeTruthy();
      expect(again).toEqual(first);
      const parcel = { pieceId: first.draft.activePiece, packagingReviewed: false };
      const shipment = await fixture.run((tx, s) => preparePackShipment(tx, s, other, first.id, parcel));
      expect((await fixture.run((tx, s) => preparePackShipment(tx, s, other, first.id, parcel))).shipmentId)
        .toBe(shipment.shipmentId);
      await expect(fixture.run((tx, s) => handoverPackShipment(tx, s, other, first.id, {
        shipmentId: shipment.shipmentId, requestId: randomUUID(), confirmed: true,
      }))).rejects.toMatchObject({ code: "PACKTISCH_LABEL_REQUIRED" });
      const upload = await app.inject({
        method: "PUT",
        url: `/api/projects/${fixture.projectId}/finance/shipping/${shipment.shipmentId}/label-file`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get("owner")!,
          "content-type": "application/octet-stream",
        },
        payload: Buffer.from("%PDF-1.4\n% synthetic local Packtisch label\n%%EOF\n"),
      });
      expect(upload.statusCode, upload.body).toBe(200);
      expect(await fixture.run((tx, s) => packShipmentStatus(tx, s, other, first.id))).toMatchObject({
        deliveryId: first.deliveryId, printJobs: [],
        shipments: [{ shipmentId: shipment.shipmentId, labelFileId: upload.json().id }],
      });
      const handover = {
        shipmentId: shipment.shipmentId, requestId: randomUUID(),
        confirmed: true as const, labelFileId: upload.json().id as string,
      };
      const dispatched = await fixture.run((tx, s) => handoverPackShipment(tx, s, other, first.id, handover));
      expect(dispatched.dispatchedAt).toBeTruthy();
      expect(await fixture.run((tx, s) => handoverPackShipment(tx, s, other, first.id, handover)))
        .toEqual(dispatched);
      expect((await read(path)).lines[0]!.outstanding).toBe(4);
      expect((await fixture.run((tx, s) => packRecoveries(tx, s, other))).items)
        .toContainEqual(expect.objectContaining({ id: first.id, status: "booked" }));
      await fixture.run(async (tx) => {
        expect(await tx.financeDelivery.count({ where: { orderId } })).toBe(1);
        expect(await tx.financeStockItem.findUniqueOrThrow({ where: { id: itemId } }))
          .toMatchObject({ onHand: 0, reserved: 0 });
      });
    } finally {
      vi.stubEnv("ORBIT_PACKTISCH", "false");
    }
  });

  it("binds two parcels to the exact reserved lot slices and posts each trace once", async () => {
    vi.stubEnv("ORBIT_PACKTISCH", "true");
    vi.stubEnv("ORBIT_INTERNAL_PACKTISCH_WORKSPACE_ID", fixture.workspaceId);
    try {
      const lot = "PACK-TRACE-LOT";
      const expiryDate = "2099-01-15";
      const item = await fixture.run(async (tx, scope) => {
        const method = await tx.logisticsShippingMethod.update({
          where: { id: shippingMethodId },
          data: { active: true, labelFormat: "pdf" },
        });
        await tx.logisticsCarrierAccount.update({
          where: { id: method.accountId! },
          data: {
            capabilities: { tracking: false, pdfLabel: true, insurance: false },
          },
        });
        const item = await createStockItem(tx, scope, {
          sku: `PACK-${randomUUID()}`,
          variant: "Synthetic dated lot",
          unit: "piece",
          location: "Test warehouse",
        });
        const { articleId } = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: item.id },
          select: { articleId: true },
        });
        const tracking = await readTrackingPolicy(tx, scope, articleId);
        await changeTrackingPolicy(tx, scope, articleId, {
          ...tracking,
          mode: "lot",
          rotation: "fefo",
          expiryRequired: true,
        });
        for (const quantity of [3, 3]) {
          await postTrackedMovement(tx, scope, item.id, {
            kind: "receipt",
            externalKey: randomUUID(),
            reason: "Synthetic lot intake",
            quantity,
            lotCode: lot,
            expiresOn: expiryDate,
          });
        }
        return item;
      });
      const { id: orderId } = await okay<{ id: string }>(
        request("POST", "/order-drafts/save-and-release", {
          requestId: randomUUID(),
          draft: orderDraft(item.id),
        }),
      );
      const path = `/orders/${orderId}/shipping-readiness`;
      await okay(policy(path, 0, true));
      const pick = salesPickListPreviewView.parse(
        await okay(request("POST", `/orders/${orderId}/pick-list/preview`, {})),
      );
      const reserved = pick.groups.flatMap(({ positions }) => positions);
      expect(reserved).toHaveLength(2);
      expect(
        reserved.every((row) => row.lotNumber === lot && row.traceId),
      ).toBe(true);
      const warehouseId = pick.groups[0]!.warehouseId;
      const station = await fixture.run(
        async (tx, scope): Promise<StationBinding> => {
          const tenant = {
            projectId: scope.projectId,
            workspaceId: scope.workspaceId,
          };
          await tx.projectModule.upsert({
            where: {
              workspaceId_projectId_moduleId: {
                ...tenant,
                moduleId: "packtisch",
              },
            },
            create: {
              ...tenant,
              moduleId: "packtisch",
              moduleVersion: "1.0.0",
              enabled: true,
            },
            update: { enabled: true },
          });
          const route = { ...tenant, warehouseId, methodId: shippingMethodId };
          if (
            !(await tx.packPilotRoute.findFirst({
              where: { ...route, enabled: true },
            }))
          )
            await tx.packPilotRoute.create({
              data: { ...route, id: randomUUID(), enabled: true },
            });
          return {
            station: await tx.packWorkstation.create({
              data: {
                ...tenant,
                id: randomUUID(),
                name: "Synthetic trace workstation",
                site: "Test",
                warehouseId,
                enabled: true,
              },
            }),
            deviceId: randomUUID(),
            role: "supervisor",
          };
        },
      );
      const ready = await read(path);
      await okay(claim(path, ready.readinessToken!));
      const session = await fixture.run((tx, scope) =>
        claimPackBarcode(tx, scope, station, `ORBIT:${orderId}`),
      );
      const submit = (action: PackAction) =>
        fixture.run((tx, scope) =>
          mutatePackSession(tx, scope, station, session.id, { ...action, contractVersion: 4 }, true),
        );
      const next = ({
        generation,
        revision,
      }: Pick<typeof session, "generation" | "revision">) => ({
        generation,
        revision,
        requestId: randomUUID(),
      });
      const position = { lineId: ready.lines[0]!.lineId, itemId: item.id };
      const firstPiece = session.draft.activePiece;
      await expect(
        submit({
          ...next(session),
          type: "quantity",
          pieceId: firstPiece,
          position,
          quantity: "6",
        }),
      ).rejects.toMatchObject({
        code: "PACKTISCH_TRACE_REQUIRES_NATIVE_REVIEW",
      });
      const wrongDate = {
        ...next(session),
        type: "trace",
        pieceId: firstPiece,
        position,
        trace: { kind: "lot", code: lot, quantity: 4, expiryDate: "2099-01-16" },
      } as const;
      const rejected = await submit(wrongDate);
      expect(rejected).toMatchObject({
        revision: session.revision,
        observation: { outcome: "rejected", reason: "PACKTISCH_EXPIRY_MISMATCH" },
      });
      expect(await submit(wrongDate)).toEqual(rejected);
      const capture = {
        ...next(session),
        type: "trace",
        pieceId: firstPiece,
        position,
        trace: { kind: "lot", code: lot, quantity: 4, expiryDate },
      } as const;
      const first = await submit(capture);
      expect(await submit(capture)).toEqual(first);
      expect(first.draft.pieces[0]!.positions[0]).toMatchObject({
        quantity: "4",
        traces: [
          { traceId: reserved[0]!.traceId, quantity: "3" },
          { traceId: reserved[1]!.traceId, quantity: "1" },
        ],
      });
      const measurements = {
        dimensionsMm: [200, 150, 100] as [number, number, number],
        weightG: 1000,
        packagingId: null,
      };
      const measured = await submit({
        ...next(first),
        type: "piece",
        pieceId: firstPiece,
        ...measurements,
      });
      await expect(
        submit({ ...next(measured), type: "check" }),
      ).rejects.toMatchObject({ code: "PACKTISCH_QUANTITY_INCOMPLETE" });
      const secondPiece = randomUUID();
      const added = await submit({
        ...next(measured),
        type: "piece",
        pieceId: secondPiece,
        ...measurements,
      });
      const filled = await submit({
        ...next(added),
        type: "trace",
        pieceId: secondPiece,
        position,
        trace: { kind: "lot", code: lot, quantity: 2, expiryDate },
      });
      const move = {
        ...next(filled),
        type: "move",
        sourcePieceId: firstPiece,
        targetPieceId: secondPiece,
        position,
        contents: {
          kind: "trace",
          traces: [{ traceId: reserved[0]!.traceId!, quantity: "1" }],
        },
      } satisfies PackAction;
      const moved = await submit(move);
      expect(await submit(move)).toEqual(moved);
      expect((await fixture.run((tx, scope) =>
        readPackSession(tx, scope, station, session.id, move.requestId),
      )).observation).toMatchObject({ outcome: "accepted" });
      await expect(submit({ ...move, requestId: randomUUID() }))
        .rejects.toMatchObject({ code: "PACKTISCH_REVISION_CHANGED" });
      expect(moved.draft.pieces.map((entry) => ({
        number: entry.number, quantity: entry.positions[0]?.quantity,
      }))).toEqual([{ number: 1, quantity: "3" }, { number: 2, quantity: "3" }]);
      expect(moved.draft.pieces[1]!.positions[0]!.traces).toContainEqual({
        traceId: reserved[0]!.traceId, quantity: "1", confirmedExpiryDate: expiryDate,
      });
      await expect(submit({ ...next(moved), type: "check" }))
        .rejects.toMatchObject({ code: "PACKAGING_MANUAL_REVIEW_REQUIRED" });
      const reviewedFirst = await submit({
        ...next(moved), type: "piece", pieceId: firstPiece, ...measurements,
        inspectionConfirmed: true,
      });
      const reviewed = await submit({
        ...next(reviewedFirst), type: "piece", pieceId: secondPiece, ...measurements,
        inspectionConfirmed: true,
      });
      const checked = await submit({ ...next(reviewed), type: "check" });
      const book = { ...next(checked), type: "book" } as const;
      const booked = await submit(book);
      expect(booked.deliveryId).toBeTruthy();
      expect(await submit(book)).toEqual(booked);
      const prepare = (pieceId: string) => fixture.run((tx, scope) =>
        preparePackShipment(tx, scope, station, session.id, {
          pieceId, packagingReviewed: false,
        }, true),
      );
      const shipments = await Promise.all([prepare(firstPiece), prepare(secondPiece)]);
      expect(shipments[0]!.shipmentId).not.toBe(shipments[1]!.shipmentId);
      expect(await prepare(firstPiece)).toEqual(shipments[0]);
      const bindings = await fixture.run((tx) => tx.packPieceShipment.findMany({
        where: { sessionId: session.id },
      }));
      expect(bindings).toHaveLength(2);
      expect(bindings).toEqual(expect.arrayContaining([
        expect.objectContaining({ pieceId: firstPiece, deliveryId: booked.deliveryId, shipmentId: shipments[0]!.shipmentId }),
        expect.objectContaining({ pieceId: secondPiece, deliveryId: booked.deliveryId, shipmentId: shipments[1]!.shipmentId }),
      ]));
      await expect(fixture.run((tx, scope) => handoverPackShipment(tx, scope, station, session.id, {
        shipmentId: shipments[0]!.shipmentId,
        requestId: randomUUID(),
        confirmed: true,
      }))).rejects.toMatchObject({ code: "PACKTISCH_LABEL_REVIEW_REQUIRED" });
      const movements = await fixture.run((tx) =>
        tx.inventoryStockTraceMovement.findMany({
          where: { itemId: item.id, delta: { lt: 0 } },
          select: { traceId: true, delta: true },
          orderBy: { traceId: "asc" },
        }),
      );
      expect(movements).toEqual(
        reserved
          .map(({ traceId, quantity }) => ({
            traceId,
            delta: -Number(quantity),
          }))
          .sort((a, b) => a.traceId!.localeCompare(b.traceId!)),
      );
    } finally {
      vi.stubEnv("ORBIT_PACKTISCH", "false");
    }
  });
});
