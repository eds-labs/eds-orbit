import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  type OrderReviewRule,
  type OrderReviewRuleInput,
  type OrderReviewRuleTest,
  type OrderReviewView,
} from "../../../packages/schemas/src/sales-order-review.ts";
import { createStockItem } from "../src/modules/inventory/contract.ts";
import { resolveOrderReviewRules } from "../src/modules/sales/order-review-rules.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)("AP08-WF.05 rule administration and native release gates", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let fixture: Awaited<ReturnType<typeof shippingFixture>>;
  let methodId: string;
  let customerId: string;
  const cookies = new Map<string, string>();

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_SALES: "true",
      ORBIT_FINANCE: "true",
      ORBIT_INVENTORY: "true",
      ORBIT_SALES_ORDER_REVIEW: "true",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    })) vi.stubEnv(key, value);
    app = await buildServer();
    fixture = await shippingFixture();
    await fixture.run(async (tx, { workspaceId, projectId }) => {
      const company = await tx.crmCompany.findUniqueOrThrow({ where: { id: fixture.companies.customerA!.id } });
      methodId = (await tx.financePaymentCondition.create({
        data: { id: randomUUID(), workspaceId, projectId, kind: "method", code: "WF05-INVOICE", name: "Synthetic invoice" },
      })).id;
      customerId = (await tx.salesCustomerProfile.create({
        data: {
          id: randomUUID(), workspaceId, projectId, partnerId: company.counterpartyId!,
          number: 640, defaultPaymentMethodId: methodId,
        },
      })).id;
    });
    for (const [index, role] of ["owner", "editor", "outsider"].entries()) {
      const { email, password } = fixture.people[role]!;
      const response = await app.inject({
        method: "POST", url: "/api/auth/sign-in/email", remoteAddress: "198.18.35." + (index + 1),
        headers: { origin: process.env.APP_ORIGIN! }, payload: { email, password },
      });
      expect(response.statusCode).toBe(200);
      const cookie = response.headers["set-cookie"];
      cookies.set(role, (Array.isArray(cookie) ? cookie : [cookie]).map((value) => value!.split(";")[0]).join("; "));
    }
  });

  afterAll(async () => {
    await app?.close();
    if (fixture) {
      await authDb.workspace.deleteMany({ where: { id: fixture.workspaceId } });
      await authDb.user.deleteMany({ where: { id: { in: Object.values(fixture.people).map(({ id }) => id) } } });
    }
    vi.unstubAllEnvs();
  });

  function call(method: "GET" | "POST" | "PUT", path: string, payload?: object, role = "owner") {
    return app.inject({
      method, url: `/api/projects/${fixture.projectId}/finance/sales${path}`,
      headers: { cookie: cookies.get(role)!, origin: process.env.APP_ORIGIN! },
      ...(payload && { payload }),
    });
  }

  async function response<T>(request: ReturnType<typeof call>): Promise<T> {
    const reply = await request;
    expect(reply.statusCode, reply.body).toBe(200);
    return reply.json();
  }

  const rules = "/order-review-rules";
  async function publish(input: OrderReviewRuleInput) {
    const saved = await response<OrderReviewRule>(call("POST", rules, input));
    const active = await response<OrderReviewRule>(
      call("POST", rules + "/" + saved.id + "/publish", { expectedVersion: saved.version }),
    );
    expect(active).toMatchObject({ id: saved.id, state: "active", version: saved.version });
    return active;
  }

  it("keeps revisions, source overrides, conflicts, pause and simulation scoped", async () => {
    const payment = { methodId, kind: "invoice" as const };
    const project = await publish({
      scope: { kind: "project" }, expectedVersion: 0,
      conditions: { mode: "automatic", stock: "full", payments: [payment] },
    });
    const shopId = randomUUID();
    const marketplaceId = randomUUID();
    const sourceId = randomUUID();
    const source = { kind: "marketplace" as const, shopId, marketplaceId, sourceId };
    const shop = await publish({
      scope: { kind: "shop", key: shopId }, expectedVersion: 0,
      conditions: { stock: "backorder", partialDelivery: true },
    });
    await publish({
      scope: { kind: "marketplace", key: marketplaceId }, expectedVersion: 0,
      conditions: { stock: "full" },
    });

    const effective = () => fixture.run((tx, scope) => resolveOrderReviewRules(tx, scope, source));
    expect(await effective()).toMatchObject({ conflict: true, policy: { mode: "review", partialDelivery: true } });
    expect(await fixture.run(
      (tx, scope) => resolveOrderReviewRules(tx, scope, source), "owner", fixture.otherProjectId,
    )).toMatchObject({ conflict: false, policy: { mode: "review", payments: [] }, revisions: [] });

    const counts = () => fixture.run(async (tx) => ({
      rules: await tx.salesOrderReviewRule.count(),
      orders: await tx.financeSaleOrder.count(),
      reviews: await tx.salesOrderReview.count(),
      decisions: await tx.salesOrderReviewDecision.count(),
      movements: await tx.financeStockMovement.count(),
      audits: await tx.auditEvent.count(),
    }));
    const baseline = await counts();
    const exact: OrderReviewRuleInput = {
      scope: { kind: "source", key: sourceId }, expectedVersion: 0,
      conditions: { stock: "backorder" },
    };
    const simulation = await response<OrderReviewRuleTest>(call("POST", rules + "/test", {
      scope: exact.scope, conditions: exact.conditions, source, scenario: "short_stock",
    }));
    expect(simulation).toMatchObject({
      conflict: false,
      policy: { mode: "automatic", stock: "backorder", payments: [payment] },
      assessment: { readyAfterRelease: true, reasons: [{ level: "informational" }] },
    });
    expect(await counts()).toEqual(baseline);

    const channel = await publish(exact);
    expect(await effective()).toMatchObject({
      conflict: false, policy: { mode: "automatic" }, revisions: expect.arrayContaining([project.id, shop.id, channel.id]),
    });
    await response(call("POST", rules + "/" + shop.id + "/pause", { expectedVersion: shop.version }));
    expect(await effective()).toMatchObject({ policy: { mode: "review" } });
    expect((await call("POST", rules, exact)).statusCode).toBe(409);
    expect((await call("GET", rules, undefined, "editor")).statusCode).toBe(403);
    expect((await call("GET", rules, undefined, "outsider")).statusCode).toBe(404);
  });

  it("keeps drafts check-only and applies holds to the existing release even when automation is off", async () => {
    const item = await fixture.run((tx, scope) => createStockItem(tx, scope, {
      sku: "WF05-HOLD", variant: "Synthetic", unit: "piece", location: "Warehouse",
    }));
    const order = await response<{ id: string; version: number }>(call("POST", "/order-drafts", {
      id: randomUUID(), customerId, currency: "EUR", address: {
        street: "Synthetic street", houseNumber: "16", postalCode: "10115", city: "Berlin", countryCode: "DE",
      },
      terms: { shippingAddress: "billing" },
      lines: [{ id: randomUUID(), itemId: item.id, description: "Synthetic item", unit: "piece", quantity: 1, unitNet: "30.00", taxBasisPoints: 1900 }],
    }));
    const review = await response<{ items: OrderReviewView[] }>(
      call("GET", "/order-reviews?orderId=" + order.id),
    );
    expect(review.items).toMatchObject([{ orderId: order.id, status: "draft", submitted: false }]);
    const hold = "/order-review-holds/customer/" + customerId;
    expect((await call("PUT", hold, { expectedVersion: 0, active: true, reason: "Synthetic hold" }, "editor")).statusCode).toBe(403);
    await response(call("PUT", hold, { expectedVersion: 0, active: true, reason: "Synthetic hold" }));
    expect((await call("PUT", hold, { expectedVersion: 0, active: true, reason: "Different hold" })).statusCode).toBe(409);

    const preview = await response<{ approvalHash: string; expectedVersion: number }>(
      call("GET", "/orders/" + order.id + "/release-preview"),
    );
    const confirm = () => call("POST", "/orders/" + order.id + "/release", {
      confirmed: true, approvalHash: preview.approvalHash, expectedVersion: preview.expectedVersion,
    });
    expect((await confirm()).json().error.code).toBe("SALES_CUSTOMER_REVIEW_HOLD");
    vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "false");
    expect((await call("GET", rules)).statusCode).toBe(404);
    expect((await confirm()).json().error.code).toBe("SALES_CUSTOMER_REVIEW_HOLD");
    vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "true");
    await response(call("PUT", hold, { expectedVersion: 1, active: false, reason: "Synthetic hold resolved" }));
    expect((await confirm()).json().error.code).toBe("SHIPPING_METHOD_REQUIRED");
    expect(await fixture.run((tx) => tx.financeStockMovement.count({ where: { itemId: item.id } }))).toBe(0);
  });
});
