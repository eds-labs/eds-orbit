import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import type { CommerceSalesOrderImport } from "../../../packages/schemas/src/sales-commerce-order-import.ts";
import { createStockItem, moveStock } from "../src/modules/inventory/contract.ts";
import { autoReleaseImportedCommerceOrder } from "../src/modules/sales/contract.ts";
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
});
