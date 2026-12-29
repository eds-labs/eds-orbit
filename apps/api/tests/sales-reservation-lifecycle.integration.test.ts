import { myNotifications } from "../src/platform/notifications/members.ts";
import { reservationAdvanceState } from "../src/modules/sales/order-advances.ts";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { createStockItem, moveStock } from "../src/modules/inventory/contract.ts";
import { confirmSalesPickList, previewSalesPickList } from "../src/modules/sales/pick-list.ts";
import { readOrderReservations, setOrderReservation } from "../src/modules/sales/order-reservations.ts";
import { expireNativeSalesReservations, reservationWorkerEnabled } from "../src/modules/sales/reservation-expiry.ts";
import { readReservationAdministration, saveReservationAutomation, saveReservationPolicy } from "../src/modules/sales/reservation-policy.ts";
import { saveStockRedistributionSettings, stockRedistributionJob } from "../src/modules/sales/released-stock.ts";
import { allocateBacklogOnReceipt } from "../src/modules/sales/receipt-allocation.ts";
import { acceptOffer, createOffer, createOrder, deliver, reserve } from "../src/modules/sales/service.ts";
import { changeReservationLifecycle } from "../src/modules/sales/reservation-bindings.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)("AP04.13 native Sales reservation lifecycle", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let fixture: Awaited<ReturnType<typeof shippingFixture>>;
  let worker: Scope;
  let ruleId: string;
  const cookies = new Map<string, string>();

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MODULES: "true", ORBIT_MODULE_ROLES: "true", ORBIT_FINANCE: "true",
      ORBIT_SALES: "true", ORBIT_INVENTORY: "true", ORBIT_ERP_WORKFLOWS: "true",
      ORBIT_SALES_AUTO_RESERVE_RECEIPTS: "false",
      ORBIT_ENTITLEMENT_MODE: "internal", EXECUTION_MODE: "test", ENABLE_EXTERNAL_WRITES: "false",
    })) vi.stubEnv(key, value);
    app = await buildServer();
    fixture = await shippingFixture();
    vi.stubEnv("ORBIT_F06_ADVANCES_PROJECT_ID", fixture.projectId);
    worker = { ...fixture.scope(), userId: "worker", role: "owner" };
    for (const [index, actor] of (["owner", "editor", "viewer", "outsider"] as const).entries()) {
      const { email, password } = fixture.people[actor]!;
      const response = await app.inject({
        method: "POST", url: "/api/auth/sign-in/email", remoteAddress: `198.18.96.${220 + index}`,
        headers: { origin: process.env.APP_ORIGIN! }, payload: { email, password },
      });
      expect(response.statusCode, response.body).toBe(200);
      const header = response.headers["set-cookie"];
      cookies.set(actor, (Array.isArray(header) ? header : [header]).map((value) => value!.split(";")[0]).join("; "));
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

  async function settings(enabled: boolean, resumeOverdue = false) {
    return fixture.run(async (tx, scope) => {
      const { version } = await readReservationAdministration(tx, scope);
      return saveReservationAutomation(tx, scope, { enabled, version, resumeOverdue });
    });
  }

  async function item(onHand = 20) {
    return fixture.run(async (tx, scope) => {
      const stock = await createStockItem(tx, scope, {
        sku: randomUUID(), variant: "Synthetic lifecycle stock", unit: "piece", location: "Lifecycle warehouse",
      });
      if (onHand) await moveStock(tx, scope, stock.id, {
        externalKey: randomUUID(), kind: "receipt", delta: onHand, reason: "Synthetic reservation expiry fixture",
      });
      return stock.id;
    });
  }

  function order(itemId: string, quantity = 10, bound = quantity) {
    return fixture.run(async (tx, scope) => {
      const { snapshot, ...input } = fixture.offerInput;
      const offer = await createOffer(tx, scope, {
        ...input, externalKey: randomUUID(), snapshot: {
          ...snapshot,
          destination: { kind: "delivery", country: "DE" },
          recipient: { ...snapshot.recipient, address: "1 Test Street\n00000 Test City" },
          lines: [{ itemId, quantity, description: "Synthetic reservation expiry", unitNet: "30.00", taxBasisPoints: 1900 }],
        },
      });
      await acceptOffer(tx, scope, offer.id);
      const created = await createOrder(tx, scope, offer.id);
      const lineId = created.lines[0]!.id;
      if (bound) await reserve(tx, scope, created.id, {
        externalKey: randomUUID(), lines: [{ lineId, quantity: bound }],
      });
      return { id: created.id, lineId, itemId };
    });
  }

  function view(id: string) {
    return fixture.run((tx, scope) => readOrderReservations(tx, scope, id));
  }

  async function due(id: string) {
    const row = (await view(id)).lifecycle?.[0];
    expect(row?.expiresAt).toBeTruthy();
    return { row: row!, time: new Date(Date.parse(row!.expiresAt!) + 100) };
  }

  function request(method: "GET" | "POST" | "PUT", path: string, payload?: object, actor = "owner", projectId = fixture.projectId) {
    return app.inject({
      method, url: `/api/projects/${projectId}/finance${path}`,
      headers: { origin: process.env.APP_ORIGIN!, cookie: cookies.get(actor) },
      payload,
    });
  }

  it("defaults off and does not assign a policy retroactively", async () => {
    const previous = await order(await item());
    expect((await view(previous.id)).lifecycle).toEqual([]);
    const value = await fixture.run((tx, scope) => saveReservationPolicy(tx, scope, {
      revision: 0, priority: 10, active: true,
      definition: { name: "One hour", mode: "duration", hours: 1, match: { origin: "native" } },
    }));
    ruleId = value.ruleId;
    const candidate = await order(await item());
    const { row, time } = await due(candidate.id);
    expect(Date.parse(row.expiresAt!) - Date.parse(row.reservedAt)).toBe(3_600_000);
    await expireNativeSalesReservations(worker, time);
    expect((await view(candidate.id)).lines[0]?.bound).toBe(10);
    expect((await view(previous.id)).lifecycle).toEqual([]);
    await settings(true);
  });

  it("expires exactly once in two workers, returns demand to backlog and records audit", async () => {
    const candidate = await order(await item());
    const { time } = await due(candidate.id);
    expect(await fixture.run((tx) => reservationWorkerEnabled(tx, worker))).toBe(true);
    await Promise.all([expireNativeSalesReservations(worker, time), expireNativeSalesReservations(worker, time)]);
    await expireNativeSalesReservations(worker, time);
    const result = await view(candidate.id);
    expect(result.lifecycle?.[0]?.reason).toBe("RESERVATION_EXPIRED");
    expect(result.lifecycle).toMatchObject([{ status: "expired", expiredQuantity: 10, waitingForSignal: true }]);
    expect(result.lines[0]).toMatchObject({ open: 10, bound: 0, consumed: 0 });
    expect(await fixture.run(async (tx) => ({
      order: (await tx.financeSaleOrder.findUniqueOrThrow({ where: { id: candidate.id } })).status,
      moves: await tx.financeStockMovement.findMany({
        where: { reason: candidate.id, reservedDelta: { lt: 0 } },
        select: { reservedDelta: true, delta: true },
      }),
      audit: await tx.auditEvent.count({ where: { resourceId: result.lifecycle![0]!.id, action: "sales.reservation.expired" } }),
      events: await tx.domainEvent.count({ where: { subjectId: candidate.id, type: "sales.reservation_expired.v1", actorKind: "system" } }),
    }))).toEqual({ order: "open", moves: [{ delta: 0, reservedDelta: -10 }], audit: 1, events: 1 });
  });

  it("keeps earlier reservation deadlines when changing a policy and replays a manual extension", async () => {
    const candidate = await order(await item());
    const original = await due(candidate.id);
    await fixture.run((tx, scope) => saveReservationPolicy(tx, scope, {
      ruleId, revision: 1, priority: 10, active: true,
      definition: { name: "Two hours", mode: "duration", hours: 2, match: { origin: "native" } },
    }));
    expect((await view(candidate.id)).lifecycle?.[0]?.expiresAt).toBe(original.row.expiresAt);
    const next = new Date(original.time.valueOf() + 18_000_000);
    const body = { action: "deadline", version: original.row.version, expiresAt: next.toISOString(),
      reason: "Synthetic extension", requestId: randomUUID() };
    const path = `/sales/orders/${candidate.id}/reservations/lifecycle/${original.row.id}`;
    const first = await request("POST", path, body);
    expect(first.statusCode, first.body).toBe(200);
    expect((await request("POST", path, body)).json()).toEqual(first.json());
    const stale = await request("POST", path, { ...body, requestId: randomUUID() });
    expect(stale.statusCode, stale.body).toBe(409);
    await expireNativeSalesReservations(worker, original.time);
    expect((await view(candidate.id)).lines[0]?.bound).toBe(10);
    await expireNativeSalesReservations(worker, next);
    expect((await view(candidate.id)).lines[0]?.bound).toBe(0);
  });

  it("retains confirmed pick and delivered quantities while releasing the separable unpicked remainder", async () => {
    const candidate = await order(await item());
    const { time } = await due(candidate.id);
    await fixture.run((tx, scope) => deliver(tx, scope, candidate.id, {
      externalKey: randomUUID(), deliveredOn: new Date().toISOString().slice(0, 10),
      lines: [{ lineId: candidate.lineId, quantity: 4 }],
    }));
    const selection = { lines: [{ lineId: candidate.lineId, quantity: 2 }] };
    await fixture.run(async (tx, scope) => {
      const { previewToken } = await previewSalesPickList(tx, scope, candidate.id, selection);
      await confirmSalesPickList(tx, scope, candidate.id, { ...selection, previewToken, requestId: randomUUID() });
    });
    await expireNativeSalesReservations(worker, time);
    const result = await view(candidate.id);
    expect(result.lines[0]).toMatchObject({ open: 6, bound: 2, consumed: 4 });
    expect(result.lifecycle).toMatchObject([{ status: "active", expiredQuantity: 4, reason: "RESERVATION_PICK_IN_PROGRESS" }]);
    const partial = result.lifecycle![0]!;
    expect(partial.waitingForSignal).toBe(true);
    await fixture.run((tx, scope) => changeReservationLifecycle(tx, scope, candidate.id, partial.id, {
      action: "reallocate", requestId: randomUUID(), reason: "Synthetic partial quantity review", version: partial.version,
    }));
    expect((await view(candidate.id)).lifecycle?.[0]?.waitingForSignal).toBe(false);
  });

  it("preserves partial and fully paid order reservations when payment commits before the worker", async () => {
    for (const partial of [true, false]) {
      const candidate = await order(await item());
      const { time } = await due(candidate.id);
      const { version } = await fixture.run((tx) => tx.financeSaleOrder.findUniqueOrThrow({ where: { id: candidate.id } }));
      const opened = await request("POST", `/sales/orders/${candidate.id}/advance-request`, {
        expectedVersion: version, required: "357.00",
      });
      expect(opened.statusCode, opened.body).toBe(200);
      const id = opened.json().request.id;
      expect(await fixture.run((tx, scope) => reservationAdvanceState(tx, scope, candidate.id))).toBe("unpaid");
      const receipt = await request("POST", `/order-advances/${id}/receipts`, {
        sourceReference: "TEST-EXPIRY-" + randomUUID(), amount: partial ? "100.00" : "357.00",
        valueDate: "2026-12-11", currency: "EUR",
      });
      expect(receipt.statusCode, receipt.body).toBe(200);
      expect(await fixture.run((tx, scope) => reservationAdvanceState(tx, scope, candidate.id))).toBe("unknown");
      const assigned = await request("POST", `/order-advances/${id}/receipts/${receipt.json().id}/actions`, {
        requestKey: randomUUID(), kind: "allocate",
      });
      expect(assigned.statusCode, assigned.body).toBe(200);
      await expireNativeSalesReservations(worker, time);
      const result = await view(candidate.id);
      expect(result.lines[0]?.bound).toBe(10);
      expect(result.lifecycle?.[0]?.reason).toBe(partial ? "RESERVATION_PAYMENT_PARTIAL" : "RESERVATION_PAYMENT_PAID");
    }
  });

  it("reserves through the native allocator only after a new authorized signal", async () => {
    const stockId = await item(6);
    const candidate = await order(stockId, 6);
    const other = await order(stockId, 3, 0);
    const { time } = await due(candidate.id);
    await fixture.run((tx, s) => saveStockRedistributionSettings(tx, s, { enabled: true, version: 0 }));
    await expireNativeSalesReservations(worker, time);
    const jobs = await fixture.run((tx, s) => tx.entity.findMany({
      where: { workspaceId: s.workspaceId, projectId: s.projectId, kind: "jobs",
        data: { path: ["topic"], equals: "sales-stock-redistribution" } },
    }));
    for (const job of jobs)
      await stockRedistributionJob.handler({ scope: worker, job: job.data as Record<string, unknown>, jobId: job.id } as Parameters<typeof stockRedistributionJob.handler>[0]);
    expect((await view(other.id)).lines[0]?.bound).toBe(3);
    expect((await view(candidate.id)).lines[0]?.bound).toBe(0);
    const at = async () => fixture.run(async (tx, scope) => {
      const receipt = await moveStock(tx, scope, stockId, {
        externalKey: randomUUID(), kind: "receipt", delta: 6, reason: "Synthetic reallocation receipt",
      });
      vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "true");
      try { await allocateBacklogOnReceipt(tx, scope, [{ movementId: receipt.id, stockItemId: stockId, quantity: 6 }]); }
      finally { vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "false"); }
    });
    await at();
    const expired = (await view(candidate.id)).lifecycle?.[0]!;
    expect(expired.waitingForSignal).toBe(true);
    await fixture.run((tx, s) => changeReservationLifecycle(tx, s, candidate.id, expired.id, {
      action: "reallocate", requestId: randomUUID(), version: expired.version, reason: "Synthetic review completed",
    }));
    await at();
    expect((await view(candidate.id)).lines[0]?.bound).toBe(6);
  });

  it("suppresses the old reminder after an extension and sends the current reminder once", async () => {
    vi.stubEnv("ORBIT_NOTIFICATIONS", "true");
    const definition = { name: "Synthetic reminder policy", mode: "duration", hours: 3, noticeLeadHours: 1, match: {} };
    const policy = await fixture.run((tx, scope) => saveReservationPolicy(tx, scope, {
      revision: 0, priority: 80, active: true, definition,
    }));
    try {
      const candidate = await order(await item());
      const { row } = await due(candidate.id);
      const old = Date.parse(row.expiresAt!);
      const later = new Date(old + 2 * 3_600_000);
      const notices = async () => (await myNotifications(fixture.scope())).items.filter(
        ({ kind, link }) => kind === "sales_reservation_expiring" && link?.endsWith(candidate.id),
      );
      await fixture.run((tx, scope) => changeReservationLifecycle(tx, scope, candidate.id, row.id, {
        action: "deadline", requestId: randomUUID(), version: row.version,
        reason: "Synthetic reminder schedule extension", expiresAt: later.toISOString(),
      }));
      await expireNativeSalesReservations(worker, new Date(old - 3_000_000));
      expect(await notices()).toHaveLength(0);
      const at = new Date(later.valueOf() - 3_000_000);
      await expireNativeSalesReservations(worker, at);
      await expireNativeSalesReservations(worker, at);
      expect(await notices()).toHaveLength(1);
      expect((await view(candidate.id)).lines[0]?.bound).toBe(10);
    } finally {
      vi.stubEnv("ORBIT_NOTIFICATIONS", "false");
      await fixture.run((tx, scope) => saveReservationPolicy(tx, scope, {
        ruleId: policy.ruleId, revision: policy.revision, active: false, priority: 80, definition,
      }));
    }
  });

  it("rejects foreign projects, denied roles and unsafe quantity changes from another writer", async () => {
    const candidate = await order(await item());
    const { row, time } = await due(candidate.id);
    const path = `/sales/orders/${candidate.id}/reservations/lifecycle/${row.id}`;
    const action = { action: "deadline", requestId: randomUUID(), version: row.version, expiresAt: null, reason: "test" };
    expect((await request("POST", path, action, "viewer")).statusCode).toBe(403);
    expect((await request("POST", path, action, "owner", fixture.otherProjectId)).statusCode).toBe(404);
    expect((await request("GET", "/sales/reservation-policies", undefined, "editor")).statusCode).toBe(403);
    const rows = await fixture.run((tx) => tx.salesReservationBinding.findMany(), "owner", fixture.otherProjectId);
    expect(rows).toEqual([]);
    await fixture.run(async (tx, scope) => {
      await tx.financeSaleLine.update({ where: { id: candidate.lineId }, data: { reserved: { decrement: 1 } } });
      const state = await readOrderReservations(tx, scope, candidate.id);
      await setOrderReservation(tx, scope, candidate.id, { externalKey: randomUUID(), lineId: candidate.lineId,
        quantity: 10, version: state.lines[0]!.version });
    });
    await expireNativeSalesReservations(worker, time);
    expect((await view(candidate.id)).lifecycle?.[0]?.status).toBe("clarification");
  });
});
