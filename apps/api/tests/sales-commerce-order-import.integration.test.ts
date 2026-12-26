import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import type { CommerceSalesOrderImport } from "../../../packages/schemas/src/sales-commerce-order-import.ts";
import type { OrderReviewPaymentEvidence } from "../../../packages/schemas/src/sales-order-review.ts";
import { createStockItem, moveStock } from "../src/modules/inventory/contract.ts";
import {
  autoReleaseImportedCommerceOrder, submitImportedCommerceOrderReview,
} from "../src/modules/sales/contract.ts";
import { readOrderReview, recheckOrderReview, submitOrderReview } from "../src/modules/sales/order-review-processing.ts";
import { changeOrderReviewRuleState, saveOrderReviewRule } from "../src/modules/sales/order-review-rules.ts";
import { createOrderDraft } from "../src/modules/sales/order-drafts.ts";
import { data, update } from "../src/shared.ts";
import { updateSalesDiscountRule } from "../src/modules/sales/discount-approvals.ts";
import { saveAndReleaseOrderDraft } from "../src/modules/sales/release-order.ts";
import { orderView } from "../src/modules/sales/service.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import * as contributions from "../src/platform/modules/contributions.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)("AP08 Commerce order auto-release", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let fixture: Awaited<ReturnType<typeof shippingFixture>>;
  let customerId: string;
  let otherCustomerId: string;
  const shopId = randomUUID();
  const otherShopId = randomUUID();
  const channelId = randomUUID();
  const otherChannelId = randomUUID();
  const allowed = { autoRelease: true, inventoryAuthority: "orbit" } as const;

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_INVENTORY: "true",
      ORBIT_FINANCE: "true",
      ORBIT_SALES: "true",
      ORBIT_LOGISTICS: "true",
      ORBIT_SALES_AUTO_RESERVE_RECEIPTS: "false",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    })) vi.stubEnv(key, value);
    app = await buildServer();
    fixture = await shippingFixture();
    vi.spyOn(contributions, "registeredCommerceSalesOrderImport").mockReturnValue(
      async (_tx, scope, { source }) =>
        [fixture.projectId, fixture.otherProjectId].includes(scope.projectId) &&
        [fixture.people.owner!.id, fixture.people.editor!.id].includes(scope.userId) &&
        [shopId, otherShopId].some((id) => id === source.shopId) &&
        [channelId, otherChannelId].some((id) => id === source.channelId)
          ? allowed
          : null,
    );
    const editorInventory = {
      projectId: fixture.projectId,
      userId: fixture.people.editor!.id,
      moduleId: "inventory",
    };
    await authDb.projectMemberModuleRole.upsert({
      where: { projectId_userId_moduleId: editorInventory },
      create: { ...editorInventory, workspaceId: fixture.workspaceId, role: "none" },
      update: { role: "none" },
    });
    customerId = await fixture.run(async (tx, scope) => {
      const company = await tx.crmCompany.findUniqueOrThrow({
        where: { id: fixture.companies.customerA!.id },
      });
      const { id } = await tx.salesCustomerProfile.create({
        data: {
          workspaceId: scope.workspaceId, projectId: scope.projectId,
          id: randomUUID(), partnerId: company.counterpartyId!, number: 913,
        },
      });
      return id;
    });
    otherCustomerId = await fixture.run(async (tx, scope) => {
      const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
      const partner = await tx.financeCounterparty.create({
        data: {
          ...tenant, id: randomUUID(),
          name: "Synthetic other shop buyer", normalizedName: "synthetic other shop buyer",
        },
      });
      await tx.crmCompany.create({
        data: {
          ...tenant, id: randomUUID(), name: partner.name,
          externalKey: "synthetic-buyer", counterpartyId: partner.id,
        },
      });
      return (await tx.salesCustomerProfile.create({
        data: { ...tenant, id: randomUUID(), partnerId: partner.id, number: 913 },
      })).id;
    }, "owner", fixture.otherProjectId);
  });

  afterAll(async () => {
    await app?.close();
    if (fixture) {
      await authDb.workspace.deleteMany({ where: { id: fixture.workspaceId } });
      await authDb.user.deleteMany({
        where: { id: { in: Object.values(fixture.people).map(({ id }) => id) } },
      });
    }
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  function order(itemId: string, customer = customerId): CommerceSalesOrderImport {
    return {
      source: { shopId, channelId, orderId: randomUUID(), revision: "1" },
      destinationKind: "delivery",
      draft: {
        customerId: customer,
        currency: "EUR",
        address: { street: "Synthetic street", houseNumber: "16", postalCode: "10115", city: "Berlin", countryCode: "DE" },
        terms: { shippingAddress: "billing" },
        lines: [{
          id: randomUUID(), itemId, description: "Synthetic shop product",
          quantity: 10, unit: "piece", unitNet: "30.00", taxBasisPoints: 1900,
        }],
      },
    };
  }

  function stock(quantity: number, projectId = fixture.projectId) {
    return fixture.run(async (tx, scope) => {
      const item = await createStockItem(tx, scope, {
        sku: `COMMERCE-${randomUUID()}`, variant: "Synthetic shop product",
        unit: "piece", location: "Test warehouse",
      });
      if (quantity > 0) await moveStock(tx, scope, item.id, {
        kind: "receipt", externalKey: randomUUID(), delta: quantity,
        reason: "Synthetic Commerce receipt",
      });
      return item.id;
    }, "owner", projectId);
  }

  function snapshot(itemId: string) {
    return fixture.run(async (tx) => ({
      orders: await tx.financeSaleOrder.count(),
      positions: await tx.financeSaleLine.count(),
      releaseAudits: await tx.auditEvent.count({ where: { action: { in: [
        "sales.order.released", "sales.order.commerce_import_released",
      ] } } }),
      reservations: await tx.financeStockMovement.count({ where: { itemId, reservedDelta: { not: 0 } } }),
      stock: await tx.financeStockItem.findUniqueOrThrow({
        where: { id: itemId }, select: { onHand: true, reserved: true },
      }),
    }));
  }

  function denied(call: Promise<unknown>, code: string, status = 409) {
    return expect(call).rejects.toMatchObject({ code, status });
  }

  it("uses the native release and partial reservation once across concurrent delivery and replay", async () => {
    const itemId = await stock(6);
    const input = order(itemId);
    const actor = fixture.scope();
    const [first, concurrent] = await Promise.all([
      autoReleaseImportedCommerceOrder(actor, input),
      autoReleaseImportedCommerceOrder(actor, input),
    ]);
    expect(first).toMatchObject({ orderId: expect.any(String), status: "released" });
    expect(concurrent).toEqual(first);
    expect(await autoReleaseImportedCommerceOrder(actor, input)).toEqual(first);

    const nativeStock = await stock(6);
    const result = await fixture.run(async (tx, scope) => {
      const manual = await saveAndReleaseOrderDraft(tx, scope, {
        requestId: randomUUID(),
        destinationKind: input.destinationKind,
        draft: {
          ...input.draft, id: randomUUID(),
          lines: [{ ...input.draft.lines[0]!, itemId: nativeStock }],
        },
      });
      const native = await orderView(tx, scope, manual.id);
      const imported = await orderView(tx, scope, first.orderId);
      const release = await tx.financeSaleOrder.findUniqueOrThrow({ where: { id: first.orderId } });
      expect(release.releaseSnapshot).toMatchObject({
        commerceImport: {
          source: input.source,
          payloadHash: expect.stringMatching(/^[0-9a-f]{64}$/),
          identityHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
        address: input.draft.address,
      });
      expect(imported).toMatchObject({
        status: native.status,
        destination: native.destination,
        lines: [{
          outstanding: native.lines[0]!.outstanding,
          reserved: native.lines[0]!.reserved,
          unitNet: native.lines[0]!.unitNet,
          taxBasisPoints: native.lines[0]!.taxBasisPoints,
        }],
      });
      expect(imported).toMatchObject({
        status: "open", lines: [{ outstanding: 10, reserved: 6 }],
      });
      return tx.auditEvent.findMany({
        where: { resourceId: imported.id, action: { in: [
          "sales.order.released", "sales.order.commerce_import_released",
        ] } },
        select: { action: true },
      });
    });
    expect(result.map(({ action }) => action).sort()).toEqual([
      "sales.order.commerce_import_released", "sales.order.released",
    ]);
    expect(await snapshot(itemId)).toMatchObject({
      reservations: 1, stock: { onHand: 6, reserved: 6 },
    });
  });

  it("scopes external IDs by shop, channel and project and rejects changed repeats", async () => {
    const itemId = await stock(0);
    const input = order(itemId);
    const actor = fixture.scope();
    const first = await autoReleaseImportedCommerceOrder(actor, input);
    const otherChannel = await autoReleaseImportedCommerceOrder(actor, {
      ...input, source: { ...input.source, channelId: otherChannelId },
    });
    const otherShop = await autoReleaseImportedCommerceOrder(actor, {
      ...input, source: { ...input.source, shopId: otherShopId },
    });
    const foreignItem = await stock(0, fixture.otherProjectId);
    const otherProject = await autoReleaseImportedCommerceOrder(fixture.scope("owner", fixture.otherProjectId), {
      ...order(foreignItem, otherCustomerId), source: input.source,
    });
    expect(new Set([first.orderId, otherChannel.orderId, otherShop.orderId, otherProject.orderId]).size).toBe(4);
    const before = await snapshot(itemId);
    await denied(autoReleaseImportedCommerceOrder(actor, {
      ...input, source: { ...input.source, revision: "2" },
    }), "COMMERCE_ORDER_IMPORT_CONFLICT");
    await denied(autoReleaseImportedCommerceOrder(actor, {
      ...input, draft: { ...input.draft, lines: [{ ...input.draft.lines[0]!, quantity: 12 }] },
    }), "COMMERCE_ORDER_IMPORT_CONFLICT");
    expect(await snapshot(itemId)).toEqual(before);
    expect(before.reservations).toBe(0);
  });

  it("requires a trusted grant, auto-release consent and Orbit reservation authority", async () => {
    const itemId = await stock(10);
    const input = order(itemId);
    const actor = fixture.scope();
    const before = await snapshot(itemId);
    const authority = vi.mocked(contributions.registeredCommerceSalesOrderImport);
    authority.mockReturnValueOnce(undefined);
    await denied(autoReleaseImportedCommerceOrder(actor, input), "COMMERCE_ORDER_SOURCE_UNAVAILABLE", 404);
    await denied(autoReleaseImportedCommerceOrder(actor, {
      ...input, source: { ...input.source, channelId: randomUUID() },
    }), "COMMERCE_ORDER_SOURCE_UNAVAILABLE", 404);
    authority.mockReturnValueOnce(async () => ({ ...allowed, autoRelease: false }));
    await denied(autoReleaseImportedCommerceOrder(actor, input), "COMMERCE_ORDER_AUTO_RELEASE_DISABLED");
    authority.mockReturnValueOnce(async () => ({ ...allowed, inventoryAuthority: "external" }));
    await denied(autoReleaseImportedCommerceOrder(actor, input), "COMMERCE_ORDER_EXTERNAL_RESERVATION_UNSUPPORTED");
    expect(await snapshot(itemId)).toEqual(before);
  });

  it("retains Sales, membership and Inventory access checks for the acting user", async () => {
    const itemId = await stock(10);
    const input = order(itemId);
    const before = await snapshot(itemId);
    await denied(autoReleaseImportedCommerceOrder(fixture.scope("viewer"), input), "FORBIDDEN", 403);
    await denied(autoReleaseImportedCommerceOrder(fixture.scope("outsider"), input), "NOT_FOUND", 404);
    await denied(autoReleaseImportedCommerceOrder({
      ...fixture.scope(), workspaceId: randomUUID(),
    }, input), "NOT_FOUND", 404);
    await denied(autoReleaseImportedCommerceOrder(fixture.scope("editor"), input), "MODULE_NOT_AVAILABLE", 404);
    const where = { id: fixture.projectId };
    await authDb.project.update({ where, data: { paused: true } });
    try {
      await denied(autoReleaseImportedCommerceOrder(fixture.scope(), input), "PROJECT_PAUSED");
    } finally {
      await authDb.project.update({ where, data: { paused: false } });
    }
    setEntitlementsResolver(() => {
      const current = defaultEntitlements();
      return {
        ...current,
        modulesAllowed: new Set(
          [...current.modulesAllowed!].filter((moduleId) => moduleId !== "sales"),
        ),
      };
    });
    try {
      await denied(
        autoReleaseImportedCommerceOrder(fixture.scope(), input),
        "MODULE_ENTITLEMENT_REQUIRED",
        403,
      );
    } finally {
      setEntitlementsResolver();
    }
    expect(await snapshot(itemId)).toEqual(before);
  });

  it("leaves no draft or stock movement on invalid mapping or a native discount approval failure", async () => {
    const itemId = await stock(10);
    const actor = fixture.scope();
    const input = order(itemId);
    const rule = await fixture.run((tx, scope) => updateSalesDiscountRule(tx, scope, {
      expectedVersion: 0, thresholdBasisPoints: 1000,
    }));
    const before = await snapshot(itemId);
    await denied(autoReleaseImportedCommerceOrder(actor, {
      ...input, draft: { ...input.draft, customerId: otherCustomerId },
    }), "NOT_FOUND", 404);
    const { itemId: _itemId, ...unmapped } = input.draft.lines[0]!;
    await denied(autoReleaseImportedCommerceOrder(actor, {
      ...input, draft: { ...input.draft, lines: [unmapped] },
    }), "COMMERCE_ORDER_LINE_UNMAPPED");
    await denied(autoReleaseImportedCommerceOrder(actor, {
      ...input, draft: {
        ...input.draft, lines: [{ ...input.draft.lines[0]!, discountBasisPoints: 1500 }],
      },
    }), "SALES_DISCOUNT_APPROVAL_REQUIRED");
    expect(await snapshot(itemId)).toEqual(before);
    await fixture.run((tx, scope) => updateSalesDiscountRule(tx, scope, {
      expectedVersion: rule.version, thresholdBasisPoints: null,
    }));
    const corrected = await autoReleaseImportedCommerceOrder(actor, input);
    expect(corrected.status).toBe("released");
    expect(await snapshot(itemId)).toMatchObject({
      orders: before.orders + 1, positions: before.positions + 1,
      reservations: 1, stock: { onHand: 10, reserved: 10 },
    });
  });

  it("pins Commerce review source revisions, recovers unresolved mappings and keeps replay side-effect free", async () => {
    const itemId = await stock(10);
    const input = order(itemId);
    const actor = fixture.scope();
    const before = await snapshot(itemId);
    vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "true");
    let paymentEvidence: OrderReviewPaymentEvidence | undefined;
    const trusted = vi.spyOn(contributions, "registeredCommerceSalesOrderReviewSource")
      .mockReturnValue(async (_tx, scope, envelope) => scope.projectId === fixture.projectId &&
        scope.userId === actor.userId && envelope.source.shopId === shopId && envelope.source.channelId === channelId
        ? {
          ...allowed,
          mappingsApproved: Boolean(envelope.draft),
          source: { kind: "shop", shopId, sourceId: channelId },
          paymentEvidence,
        }
        : null);
    try {
      const unresolved = {
        source: input.source,
        revisionSequence: 1,
        unresolvedLines: [{ reference: "SYNTHETIC-SKU", code: "ARTICLE_UNMAPPED" }],
      };
      const [first, duplicate] = await Promise.all([
        submitImportedCommerceOrderReview(actor, unresolved),
        submitImportedCommerceOrderReview(actor, unresolved),
      ]);
      expect(first).toMatchObject({ orderId: null, status: "pending", sourceReference: input.source.orderId });
      expect(duplicate).toEqual(first);
      vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "false");
      await denied(autoReleaseImportedCommerceOrder(actor, input), "COMMERCE_ORDER_REVIEW_PENDING");
      vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "true");
      expect(await snapshot(itemId)).toEqual(before);
      await denied(submitImportedCommerceOrderReview(actor, {
        ...unresolved, source: { ...input.source, shopId: randomUUID() },
      }), "COMMERCE_ORDER_SOURCE_UNAVAILABLE", 404);
      await denied(submitImportedCommerceOrderReview(actor, {
        ...unresolved, unresolvedLines: [{ reference: "CHANGED", code: "ARTICLE_UNMAPPED" }],
      }), "COMMERCE_ORDER_IMPORT_CONFLICT");

      trusted.mockReturnValueOnce(async () => ({
        ...allowed, mappingsApproved: false, source: { kind: "shop", shopId, sourceId: channelId },
      }));
      const separatelyUnapproved = await submitImportedCommerceOrderReview(actor, {
        ...unresolved, source: { ...input.source, orderId: randomUUID() },
      });
      expect(separatelyUnapproved.orderId).toBeNull();

      const mapped = { ...input, source: { ...input.source, revision: "two" }, revisionSequence: 2 };
      const updated = await submitImportedCommerceOrderReview(actor, mapped);
      expect(updated).toMatchObject({ id: first.id, orderId: null, status: "pending" });
      await denied(submitImportedCommerceOrderReview(actor, unresolved), "COMMERCE_ORDER_IMPORT_CONFLICT");
      await runReview(first.id, first.version);
      trusted.mockReturnValueOnce(async () => ({
        ...allowed, mappingsApproved: false, source: { kind: "shop", shopId, sourceId: channelId },
      }));
      await runReview(separatelyUnapproved.id, separatelyUnapproved.version);
      const blocked = await fixture.run((tx, scope) => readOrderReview(tx, scope, separatelyUnapproved.id));
      expect(blocked).toMatchObject({
        orderId: null, status: "needs_review", reasons: expect.arrayContaining([{ code: "COMMERCE_ORDER_LINE_UNMAPPED", level: "hard" }]),
      });
      expect(await snapshot(itemId)).toEqual(before);
      await runReview(updated.id, updated.version, true);
      const result = await fixture.run((tx, scope) => readOrderReview(tx, scope, first.id));
      expect(result).toMatchObject({
        id: first.id, orderId: expect.any(String), status: "needs_review",
        reasons: expect.arrayContaining([expect.objectContaining({ code: "SHIPPING_METHOD_REQUIRED" })]),
      });
      expect(await snapshot(itemId)).toMatchObject({
        orders: before.orders + 1, positions: before.positions, reservations: before.reservations,
      });
      const decisionCount = await fixture.run((tx) =>
        tx.salesOrderReviewDecision.count({ where: { reviewId: first.id, kind: "evaluated" } }),
      );
      expect(decisionCount).toBe(1);

      paymentEvidence = {
        state: "paid", reference: "SYNTHETIC-EVIDENCE",
        currency: "EUR", amount: "357.00", verifiedAt: new Date().toISOString(),
      };
      const paid = await submitImportedCommerceOrderReview(actor, mapped);
      expect(paid).toMatchObject({ id: result.id, orderId: result.orderId, status: "pending", version: result.version + 1 });
      expect(await submitImportedCommerceOrderReview(actor, mapped)).toEqual(paid);
      paymentEvidence = { ...paymentEvidence, state: "refunded" };
      await denied(submitImportedCommerceOrderReview(actor, mapped), "COMMERCE_ORDER_PAYMENT_EVIDENCE_STALE");
      await runReview(paid.id, paid.version);
      const disputed = await fixture.run((tx, scope) => readOrderReview(tx, scope, paid.id));
      expect(disputed).toMatchObject({
        status: "needs_review", reasons: expect.arrayContaining([{
          code: "COMMERCE_ORDER_PAYMENT_EVIDENCE_STALE", level: "hard",
        }]),
      });
      expect((await snapshot(itemId)).reservations).toBe(before.reservations);

      // The connector may resolve local mappings later without changing the order payload.
      trusted.mockReturnValueOnce(async () => ({
        ...allowed, mappingsApproved: true, resolvedDraft: input.draft,
        source: { kind: "shop", shopId, sourceId: channelId },
      }));
      const retry = await fixture.run((tx, scope) => recheckOrderReview(tx, scope, blocked.id, {
        expectedVersion: blocked.version,
      }));
      await runReview(retry.id, retry.version);
      const repaired = await fixture.run((tx, scope) => readOrderReview(tx, scope, blocked.id));
      expect(repaired).toMatchObject({
        id: blocked.id, orderId: expect.any(String), status: "needs_review",
        reasons: expect.arrayContaining([expect.objectContaining({ code: "SHIPPING_METHOD_REQUIRED" })]),
      });
      expect(await snapshot(itemId)).toMatchObject({
        orders: before.orders + 2, positions: before.positions, reservations: before.reservations,
      });
    } finally {
      trusted.mockRestore();
      vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "false");
    }
  });

  it("recognizes a legacy release after enabling the review workflow", async () => {
    const itemId = await stock(10);
    const actor = fixture.scope();
    const input = order(itemId);
    const previous = await autoReleaseImportedCommerceOrder(actor, input);
    const before = await snapshot(itemId);
    vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "true");
    try {
      expect(await autoReleaseImportedCommerceOrder(actor, input)).toEqual(previous);
      expect(await autoReleaseImportedCommerceOrder(actor, input)).toEqual(previous);
      expect(await snapshot(itemId)).toEqual(before);
    } finally {
      vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "false");
    }
  });

  async function runReview(resourceId: string, version: number, concurrent = false) {
    const definition = contributions.registeredJobs().get("sales_order_review");
    expect(definition).toBeDefined();
    const actor = fixture.scope();
    const scope = { ...actor, userId: "worker" };
    const job = await fixture.run(async (tx) => {
      const queued = await tx.entity.findFirstOrThrow({
        where: { projectId: actor.projectId, kind: "jobs", data: {
          path: ["idempotencyKey"], equals: `sales_order_review:${resourceId}:${version}`,
        } },
      });
      return update(tx, scope, queued, {
        ...data(queued), status: "running", attempts: 1, worker: "wf05-integration",
        leaseUntil: new Date(Date.now() + 120_000).toISOString(),
      });
    });
    const input = { scope, job: data(job), jobId: job.id, executionMode: "test" as const };
    await Promise.all(concurrent
      ? [definition!.handler(input), definition!.handler(input)]
      : [definition!.handler(input)]);
  }

  it("uses a matching receipt to resume and automatically release a waiting native order once", async () => {
    vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "true");
    try {
      const { methodId, paymentMethodId } = await fixture.run(async (tx, scope) => {
        const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
        const sender = await tx.logisticsSenderProfile.create({ data: {
          ...tenant, id: randomUUID(), code: "WF05-SENDER", name: "Synthetic dispatch",
          address: { name: "Synthetic dispatch", street: "1 Test Lane",
            postalCode: "10115", city: "Berlin", country: "DE" },
        } });
        const carrier = await tx.logisticsCarrier.create({ data: {
          ...tenant, id: randomUUID(), code: "WF05-CARRIER", name: "Synthetic carrier",
        } });
        const account = await tx.logisticsCarrierAccount.create({ data: {
          ...tenant, id: randomUUID(), code: "WF05-ACCOUNT", name: "Synthetic carrier account",
          carrierId: carrier.id, environment: "manual", productCodes: ["standard"],
          capabilities: { tracking: false, pdfLabel: false, insurance: false },
        } });
        const method = await tx.logisticsShippingMethod.create({ data: {
          ...tenant, id: randomUUID(), code: "WF05-STANDARD", name: "Synthetic standard",
          type: "standard", senderProfileId: sender.id, accountId: account.id, productCode: "standard",
        } });
        const payment = await tx.financePaymentCondition.create({ data: {
          ...tenant, id: randomUUID(), kind: "method", code: "WF05-BILL", name: "Synthetic invoice",
        } });
        return { methodId: method.id, paymentMethodId: payment.id };
      });
      await fixture.run(async (tx, scope) => {
        const rule = await saveOrderReviewRule(tx, scope, {
          scope: { kind: "source_type", key: "orbit" }, expectedVersion: 0,
          conditions: { mode: "automatic", stock: "full", payments: [{ methodId: paymentMethodId, kind: "invoice" }] },
        });
        await changeOrderReviewRuleState(tx, scope, rule.id, rule.version, "active");
      });
      const itemId = await stock(0);
      const input = order(itemId);
      const draft = await fixture.run((tx, scope) => createOrderDraft(tx, scope, {
        ...input.draft, id: randomUUID(),
        terms: { ...input.draft.terms, shippingMethodId: methodId, paymentMethodId },
      }));
      const submitted = await fixture.run((tx, scope) =>
        submitOrderReview(tx, scope, { orderId: draft.id, expectedVersion: draft.version }),
      );
      await runReview(submitted.id, submitted.version, true);
      const waiting = await fixture.run((tx, scope) => readOrderReview(tx, scope, submitted.id));
      expect(waiting).toMatchObject({
        status: "waiting", reasons: [{ code: "ORDER_REVIEW_STOCK_SHORT", level: "review" }],
      });
      expect((await snapshot(itemId)).reservations).toBe(0);
      await fixture.run((tx, scope) => moveStock(tx, scope, itemId, {
        kind: "receipt", externalKey: randomUUID(), delta: 10, reason: "Synthetic WF05 recheck receipt",
      }));
      const resumed = await fixture.run((tx, scope) => readOrderReview(tx, scope, submitted.id));
      expect(resumed.status).toBe("pending");
      await runReview(resumed.id, resumed.version, true);
      const released = await fixture.run((tx, scope) => readOrderReview(tx, scope, submitted.id));
      expect(released).toMatchObject({ orderId: draft.id, status: "released", readyAfterRelease: true });
      expect((await snapshot(itemId)).reservations).toBe(1);
    } finally {
      vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "false");
    }
  });

});
