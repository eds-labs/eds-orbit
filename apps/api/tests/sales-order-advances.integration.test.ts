import { randomUUID } from "node:crypto";
import type * as PdfJs from "pdfjs-dist";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  financeAdvanceDetailView,
  financeAdvanceReceiptView,
  salesOrderAdvanceView,
  type FinanceAdvanceActionInput,
} from "../../../packages/schemas/src/sales-order-advance.ts";
import { salesDeliveryPreviewView } from "../../../packages/schemas/src/sales-delivery-assistant.ts";
import { consolidatedDeliveryPreviewView } from "../../../packages/schemas/src/sales-consolidated-delivery.ts";
import { salesShippingReadinessView } from "../../../packages/schemas/src/sales-shipping-readiness.ts";
import { buildServer } from "../src/server.ts";
import type { SaleDestination } from "../src/modules/sales/operations-context.ts";
import { moveStock } from "../src/modules/inventory/contract.ts";
import {
  f06PostingAccounts,
  f06TestBankMemo,
} from "../src/modules/finance/order-advances-profile.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
  reserve,
} from "../src/modules/sales/service.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const valueDate = "2026-12-11";
const deliveredOn = new Date().toISOString().slice(0, 10);
type Actor = "owner" | "editor" | "viewer" | "outsider";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.23 F06 order advances",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    const cookies = new Map<Actor, string>();

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      app = await buildServer();
      fixture = await shippingFixture();
      vi.stubEnv("ORBIT_F06_ADVANCES_PROJECT_ID", fixture.projectId);
      await authDb.projectMemberModuleRole.createMany({
        data: [
          { userId: fixture.people.editor!.id, role: "none" },
          { userId: fixture.people.viewer!.id, role: "editor" },
        ].map(({ userId, role }) => ({
          workspaceId: fixture.workspaceId,
          projectId: fixture.projectId,
          moduleId: "finance",
          userId,
          role,
        })),
      });
      for (const [index, actor] of (
        ["owner", "editor", "viewer", "outsider"] as const
      ).entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.92.${30 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const headers = response.headers["set-cookie"];
        cookies.set(
          actor,
          (Array.isArray(headers) ? headers : [headers])
            .map((value) => value!.split(";")[0])
            .join("; "),
        );
      }
    });

    afterAll(async () => {
      await app?.close();
      if (fixture) {
        await authDb.workspace.deleteMany({
          where: { id: fixture.workspaceId },
        });
        await authDb.user.deleteMany({
          where: {
            id: { in: Object.values(fixture.people).map(({ id }) => id) },
          },
        });
      }
      vi.unstubAllEnvs();
    });

    function request(
      method: "GET" | "POST" | "PUT",
      path: string,
      payload?: object,
      actor: Actor = "owner",
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}/finance${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(actor)!,
        },
        payload,
      });
    }

    async function okay(response: ReturnType<typeof request>) {
      const result = await response;
      expect(result.statusCode, result.body).toBeGreaterThanOrEqual(200);
      expect(result.statusCode, result.body).toBeLessThan(300);
      return result.json();
    }

    async function denied(
      response: ReturnType<typeof request>,
      status: number,
      code?: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      if (code) expect(result.json()).toMatchObject({ error: { code } });
    }

    function order(
      customer: "customerA" | "customerB" = "customerA",
      reserveStock = false,
      destination: SaleDestination | null = { kind: "delivery", country: "DE" },
    ) {
      return fixture.run(async (tx, scope) => {
        const template = fixture.offerInput;
        const offer = await createOffer(tx, scope, {
          ...template,
          companyId: fixture.companies[customer]!.id,
          externalKey: randomUUID(),
          snapshot: {
            ...template.snapshot,
            recipient: {
              ...template.snapshot.recipient,
              address: "1 Test Street\n00000 Test City",
            },
            destination: destination ?? undefined,
            lines: [{ ...template.snapshot.lines[0]!, unitNet: "500.00" }],
          },
        });
        await acceptOffer(tx, scope, offer.id);
        const opened = await createOrder(tx, scope, offer.id);
        if (reserveStock)
          return reserve(tx, scope, opened.id, {
            externalKey: randomUUID(),
            lines: [{ lineId: opened.lines[0]!.id, quantity: 2 }],
          });
        return opened;
      });
    }

    type Order = Awaited<ReturnType<typeof order>>;
    const line = (row: Order) => ({ lineId: row.lines[0]!.id, quantity: 1 });
    const receiptPath = (requestId: string) =>
      `/order-advances/${requestId}/receipts`;
    const bank = (amount: string) => ({
      sourceReference: `TEST-F06-${randomUUID()}`,
      amount,
      valueDate,
      currency: "EUR",
    });

    async function record(row: Order, actor?: Actor) {
      const view = await okay(
        request("GET", `/sales/records/order/${row.id}`, undefined, actor),
      );
      return salesOrderAdvanceView.parse(view.orderAdvance);
    }

    async function advance(row: Order) {
      const view = salesOrderAdvanceView.parse(
        await okay(
          request("POST", `/sales/orders/${row.id}/advance-request`, {
            expectedVersion: row.version,
            required: "357.00",
          }),
        ),
      );
      expect(view).toMatchObject({
        status: "held",
        request: { required: "357.00", currency: "EUR" },
        effective: "0.00",
        available: "0.00",
      });
      return view.request!.id;
    }

    function confirm(
      requestId: string,
      input: ReturnType<typeof bank>,
      actor: Actor = "viewer",
    ) {
      return request("POST", receiptPath(requestId), input, actor);
    }

    async function receipt(requestId: string, input: ReturnType<typeof bank>) {
      return financeAdvanceReceiptView.parse(
        await okay(confirm(requestId, input)),
      );
    }

    function act(
      requestId: string,
      receiptId: string,
      action: FinanceAdvanceActionInput,
    ) {
      return request(
        "POST",
        `${receiptPath(requestId)}/${receiptId}/actions`,
        action,
        "viewer",
      );
    }

    async function assign(requestId: string, receiptId: string) {
      return okay(
        act(requestId, receiptId, {
          kind: "allocate",
          requestKey: randomUUID(),
        }),
      );
    }

    function reverse(requestId: string, receiptId: string) {
      return act(requestId, receiptId, {
        kind: "reverse",
        requestKey: randomUUID(),
        valueDate: deliveredOn,
        reversalReference: `TEST-F06-REV-${randomUUID()}`,
      });
    }

    function moves(orderIds: string[]) {
      return fixture.run((tx) =>
        tx.financeStockMovement.findMany({
          where: { reason: { in: orderIds } },
          select: { kind: true, reason: true, delta: true },
          orderBy: { id: "asc" },
        }),
      );
    }

    async function posting(entryId: string) {
      return fixture.run(async (tx) => {
        const lines = await tx.financeJournalLine.findMany({
          where: { entryId },
        });
        const accounts = await tx.financeAccount.findMany({
          where: { id: { in: lines.map(({ accountId }) => accountId) } },
        });
        const codes = new Map(accounts.map(({ id, code }) => [id, code]));
        return Object.fromEntries(
          lines.map(({ accountId, side, amountMicros, currency }) => [
            codes.get(accountId),
            [side, amountMicros, currency],
          ]),
        );
      });
    }

    it("requires a known German physical destination for the pilot", async () => {
      for (const destination of [
        null,
        { kind: "delivery", country: "AT" },
      ] as const) {
        const row = await order("customerA", false, destination);
        await denied(
          request("POST", `/sales/orders/${row.id}/advance-request`, {
            expectedVersion: row.version,
            required: "357.00",
          }),
          409,
          "SALES_ADVANCE_ORDER_INELIGIBLE",
        );
        expect(
          await okay(request("GET", `/sales/records/order/${row.id}`)),
        ).not.toHaveProperty("orderAdvance");
      }
      const pickup = await order("customerA", false, {
        kind: "pickup",
        country: "DE",
      });
      await advance(pickup);
    });

    async function shippingReadiness(row: Order, actor: Actor = "owner") {
      return salesShippingReadinessView.parse(await okay(
        request("GET", `/sales/orders/${row.id}/shipping-readiness`, undefined, actor),
      ));
    }

    it("holds at zero and 100 EUR, admits 357 EUR, and holds again after a bank reversal", async () => {
      const row = await order("customerA", true);
      expect((await record(row)).status).toBe("no_request");
      const id = await advance(row);
      const path = `/sales/orders/${row.id}/deliver`;
      const delivery = {
        externalKey: randomUUID(),
        deliveredOn,
        lines: [line(row)],
      };
      const trackedMoves = await moves([row.id]);
      expect(await shippingReadiness(row, "editor")).toMatchObject({
        state: "blocked", reasons: expect.arrayContaining(["PAYMENT_REQUIRED"]),
      });
      await denied(request("POST", path, delivery), 409, "SALES_ADVANCE_HELD");

      const first = await receipt(id, bank("100.00"));
      expect(first).toMatchObject({
        amount: "100.00",
        net: "84.03",
        tax: "15.97",
        state: "unassigned",
      });
      expect(await record(row)).toMatchObject({
        status: "held",
        effective: "0.00",
        available: "0.00",
      });
      await assign(id, first.id);
      expect(await record(row)).toMatchObject({
        status: "held",
        effective: "100.00",
        available: "100.00",
      });
      await denied(request("POST", path, delivery), 409, "SALES_ADVANCE_HELD");
      expect(await moves([row.id])).toEqual(trackedMoves);

      const second = await receipt(id, bank("257.00"));
      expect(second).toMatchObject({
        amount: "257.00",
        net: "215.97",
        tax: "41.03",
        state: "unassigned",
      });
      await assign(id, second.id);
      expect(await record(row, "editor")).toMatchObject({
        status: "satisfied",
        effective: null,
        available: null,
        canReadFinance: false,
        canWriteFinance: false,
      });
      expect(await record(row)).toMatchObject({
        status: "satisfied",
        effective: "357.00",
        available: "357.00",
      });

      expect((await shippingReadiness(row, "editor")).reasons).not.toContain("PAYMENT_REQUIRED");

      const pdfPath = `${receiptPath(id)}/${second.id}/pdf`;
      const pdf = await request("GET", pdfPath, undefined, "viewer");
      expect(pdf.statusCode, pdf.body).toBe(200);
      expect(pdf.headers["content-type"]).toMatch(/^application\/pdf/);
      const pdfLibrary = "pdfjs-dist/legacy/build/pdf.mjs";
      const { getDocument } = (await import(pdfLibrary)) as typeof PdfJs;
      const task = getDocument({
        data: Uint8Array.from(pdf.rawPayload),
        verbosity: 0,
      });
      try {
        const page = await (await task.promise).getPage(1);
        const text = (await page.getTextContent()).items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ");
        for (const value of [
          "TESTBELEG",
          row.id,
          second.sourceReference,
          "257.00",
          "215.97",
          "41.03",
        ])
          expect(text).toContain(value);
      } finally {
        await task.destroy();
      }

      vi.stubEnv("ORBIT_F06_ADVANCES_PROJECT_ID", fixture.otherProjectId);
      try {
        expect((await record(row)).status).toBe("unavailable");
        await denied(
          request("POST", path, delivery),
          409,
          "SALES_ADVANCE_UNAVAILABLE",
        );
      } finally {
        vi.stubEnv("ORBIT_F06_ADVANCES_PROJECT_ID", fixture.projectId);
      }

      const foreign = { kind: "delivery", country: "AT" } as const;
      await denied(
        request("POST", path, { ...delivery, destination: foreign }),
        409,
        "SALES_ADVANCE_FULFILLMENT_UNAVAILABLE",
      );
      const retargeted = await okay(
        request("PUT", `/sales/orders/${row.id}/destination`, {
          expectedVersion: row.version,
          destination: foreign,
        }),
      );
      expect(await record(row)).toMatchObject({
        status: "unavailable",
        effective: null,
        canReadFinance: true,
      });
      await denied(
        confirm(id, bank("1.00")),
        409,
        "FINANCE_ADVANCE_REQUEST_STALE",
      );
      await denied(
        request("POST", path, {
          ...delivery,
          destination: { kind: "delivery", country: "DE" },
        }),
        409,
        "SALES_ADVANCE_FULFILLMENT_UNAVAILABLE",
      );
      expect(await moves([row.id])).toEqual(trackedMoves);
      await okay(
        request("PUT", `/sales/orders/${row.id}/destination`, {
          expectedVersion: retargeted.version,
          destination: { kind: "delivery", country: "DE" },
        }),
      );

      const booked = await okay(request("POST", path, delivery));
      expect(booked).toMatchObject({ orderId: row.id });
      expect(await okay(reverse(id, second.id))).toMatchObject({
        state: "reversed",
        requestId: null,
      });
      expect(await record(row)).toMatchObject({
        status: "held",
        effective: "100.00",
        available: "100.00",
      });
      await denied(
        request("POST", path, { ...delivery, externalKey: randomUUID() }),
        409,
        "SALES_ADVANCE_HELD",
      );
      expect(await okay(request("POST", path, delivery))).toEqual(booked);
      expect((await request("GET", pdfPath)).rawPayload).toEqual(
        pdf.rawPayload,
      );

      const { receiptRow, correction } = await fixture.run(async (tx) => ({
        receiptRow: await tx.financeAdvanceReceipt.findUniqueOrThrow({
          where: { id: second.id },
        }),
        correction: await tx.financeAdvanceAction.findFirstOrThrow({
          where: { receiptId: second.id, kind: "reverse" },
        }),
      }));
      expect(await posting(receiptRow.journalEntryId)).toEqual({
        "F06-BANK": ["debit", 257_000_000n, "EUR"],
        "F06-ADVANCES": ["credit", 215_970_000n, "EUR"],
        "F06-VAT": ["credit", 41_030_000n, "EUR"],
      });
      expect(await posting(correction.journalEntryId!)).toEqual({
        "F06-BANK": ["credit", 257_000_000n, "EUR"],
        "F06-ADVANCES": ["debit", 215_970_000n, "EUR"],
        "F06-VAT": ["debit", 41_030_000n, "EUR"],
      });
    });

    it("uses the bank identity once and keeps removal of an assignment separate from a bank reversal", async () => {
      const row = await order();
      const otherOrder = await order();
      const foreignCustomer = await order("customerB");
      const id = await advance(row);
      const sameCustomerId = await advance(otherOrder);
      const foreignId = await advance(foreignCustomer);
      const input = bank("357.00");
      await denied(confirm(id, { ...input, currency: "USD" }), 400);
      await denied(confirm(id, input, "editor"), 404);
      await denied(
        request("GET", `/order-advances/${id}`, undefined, "outsider"),
        404,
      );
      await denied(
        request(
          "GET",
          `/order-advances/${id}`,
          undefined,
          "owner",
          fixture.otherProjectId,
        ),
        404,
      );

      const [first, retry] = await Promise.all([
        receipt(id, input),
        receipt(id, input),
      ]);
      expect(retry).toEqual(first);
      await denied(
        confirm(id, { ...input, amount: "357.01" }),
        409,
        "FINANCE_ADVANCE_SOURCE_CONFLICT",
      );
      await denied(
        confirm(sameCustomerId, input),
        409,
        "FINANCE_ADVANCE_SOURCE_CONFLICT",
      );
      await denied(
        act(foreignId, first.id, {
          kind: "allocate",
          requestKey: randomUUID(),
        }),
        404,
      );

      const action = { kind: "allocate" as const, requestKey: randomUUID() };
      const [assigned, exactReplay] = await Promise.all([
        okay(act(id, first.id, action)),
        okay(act(id, first.id, action)),
      ]);
      expect(assigned).toEqual(exactReplay);
      expect(assigned).toMatchObject({ state: "assigned", requestId: id });
      await denied(
        act(sameCustomerId, first.id, {
          kind: "allocate",
          requestKey: randomUUID(),
        }),
        409,
      );
      const unassign = {
        kind: "deallocate" as const,
        requestKey: randomUUID(),
      };
      expect(await okay(act(id, first.id, unassign))).toMatchObject({
        state: "unassigned",
      });
      expect(await okay(act(id, first.id, action))).toEqual(assigned);
      expect(await record(row)).toMatchObject({
        status: "held",
        effective: "0.00",
      });
      await assign(sameCustomerId, first.id);
      expect(await record(otherOrder)).toMatchObject({
        status: "satisfied",
        effective: "357.00",
      });

      const detail = financeAdvanceDetailView.parse(
        await okay(
          request(
            "GET",
            `/order-advances/${sameCustomerId}`,
            undefined,
            "viewer",
          ),
        ),
      );
      expect(detail.receipts).toEqual([
        expect.objectContaining({ id: first.id, requestId: sameCustomerId }),
      ]);
      const evidence = await fixture.run(async (tx) => {
        const original = await tx.financeAdvanceReceipt.findUniqueOrThrow({
          where: { id: first.id },
        });
        return {
          receipts: await tx.financeAdvanceReceipt.count({
            where: { sourceReference: input.sourceReference },
          }),
          actions: await tx.financeAdvanceAction.count({
            where: { receiptId: first.id },
          }),
          reversals: await tx.financeJournalEntry.count({
            where: { reversalOfId: original.journalEntryId },
          }),
        };
      });
      expect(evidence).toEqual({ receipts: 1, actions: 3, reversals: 0 });
      const excess = await receipt(id, bank("1190.01"));
      expect(excess).toMatchObject({ state: "unassigned" });
      await denied(
        act(id, excess.id, { kind: "allocate", requestKey: randomUUID() }),
        409,
        "FINANCE_ADVANCE_ALLOCATION_EXCEEDS_ORDER",
      );
      expect(await record(row)).toMatchObject({
        status: "held",
        effective: "0.00",
      });
    });

    it("keeps receipts on their reviewed commercial revision and retains a committed delivery replay", async () => {
      await fixture.run((tx, scope) =>
        moveStock(tx, scope, fixture.itemId, {
          externalKey: "f06-revision-fixture-receipt",
          kind: "receipt",
          delta: 2,
          reason: "Synthetic stock for revision and delivery replay",
        }),
      );
      const row = await order("customerA", true);
      const originalRequest = await advance(row);
      const originalReceipt = await receipt(originalRequest, bank("357.00"));
      await assign(originalRequest, originalReceipt.id);

      const path = `/sales/orders/${row.id}`;
      const delivery = {
        externalKey: randomUUID(),
        deliveredOn,
        lines: [line(row)],
      };
      const booked = await okay(request("POST", `${path}/deliver`, delivery));
      const amendment = {
        kind: "amendment",
        expectedVersion: row.version + 1,
        reason: "Synthetic increase to the open order quantity",
        lines: [{ lineId: row.lines[0]!.id, openQuantity: 2 }],
      };
      const preview = await okay(
        request("POST", `${path}/revisions/preview`, amendment),
      );
      const revised = await okay(
        request("POST", `${path}/revisions`, {
          ...amendment,
          approvalHash: preview.approvalHash,
          externalKey: randomUUID(),
          confirmed: true,
        }),
      );
      expect(revised.revision).toBe(row.orderRevision + 1);
      expect(await record(row)).toMatchObject({
        status: "revision_changed",
        request: { id: originalRequest, orderVersion: row.orderRevision },
        effective: null,
        canRequest: true,
      });

      expect(await shippingReadiness(row)).toMatchObject({
        state: "blocked", reasons: expect.arrayContaining(["PAYMENT_REVISION_CHANGED"]),
      });

      const next = { ...delivery, externalKey: randomUUID() };
      await denied(
        request("POST", `${path}/deliver`, next),
        409,
        "SALES_ADVANCE_REVISION_CHANGED",
      );
      expect(await okay(request("POST", `${path}/deliver`, delivery))).toEqual(
        booked,
      );

      const reviewedRequest = await advance({
        ...row,
        version: row.version + 2,
      });
      expect(reviewedRequest).not.toBe(originalRequest);
      expect(await record(row)).toMatchObject({
        status: "held",
        request: { id: reviewedRequest, orderVersion: revised.revision },
        effective: "0.00",
        previousRequests: [
          { id: originalRequest, orderVersion: row.orderRevision },
        ],
      });
      const salesOnly = await record(row, "editor");
      expect(salesOnly.canReadFinance).toBe(false);
      expect(salesOnly).not.toHaveProperty("previousRequests");
      const oldDetail = financeAdvanceDetailView.parse(
        await okay(
          request(
            "GET",
            `/order-advances/${originalRequest}`,
            undefined,
            "viewer",
          ),
        ),
      );
      expect(oldDetail.receipts).toContainEqual(
        expect.objectContaining({
          id: originalReceipt.id,
          state: "assigned",
          requestId: originalRequest,
        }),
      );
      await denied(
        request(
          "GET",
          `/order-advances/${originalRequest}`,
          undefined,
          "editor",
        ),
        404,
      );
      await denied(
        request("POST", `${path}/deliver`, next),
        409,
        "SALES_ADVANCE_HELD",
      );
      await denied(
        act(reviewedRequest, originalReceipt.id, {
          kind: "allocate",
          requestKey: randomUUID(),
        }),
        409,
        "FINANCE_ADVANCE_ALREADY_ASSIGNED",
      );
      await okay(
        act(originalRequest, originalReceipt.id, {
          kind: "deallocate",
          requestKey: randomUUID(),
        }),
      );
      await assign(reviewedRequest, originalReceipt.id);
      expect(await record(row)).toMatchObject({
        status: "satisfied",
        effective: "357.00",
      });
      expect(
        await okay(request("POST", `${path}/deliver`, next)),
      ).toMatchObject({ orderRevision: revised.revision });
    });

    it("checks all sources before a consolidated write and retains the gate for a remainder", async () => {
      const funded = await order();
      const held = await order();
      const funds = await advance(funded);
      const pending = await advance(held);
      await assign(funds, (await receipt(funds, bank("357.00"))).id);
      const path = "/sales/consolidated-deliveries";
      const input = {
        deliveredOn,
        sources: [
          { orderId: funded.id, lines: [line(funded)] },
          { orderId: held.id, lines: [line(held)] },
        ],
      };
      const approved = consolidatedDeliveryPreviewView.parse(
        await okay(request("POST", `${path}/preview`, input)),
      );
      const booking = {
        ...input,
        approvalHash: approved.approvalHash,
        confirmed: true,
        externalKey: randomUUID(),
      };
      await denied(
        request("POST", `${path}/book`, booking),
        409,
        "SALES_ADVANCE_HELD",
      );
      expect(await moves([funded.id, held.id])).toEqual([]);

      const second = await receipt(pending, bank("357.00"));
      await assign(pending, second.id);
      const result = await okay(request("POST", `${path}/book`, booking));
      expect(result.orders).toHaveLength(2);
      expect((await record(held)).status).toBe("satisfied");

      const assistant = `/sales/orders/${held.id}/delivery-assistant`;
      const remainder = { deliveredOn, lines: [line(held)] };
      const preview = salesDeliveryPreviewView.parse(
        await okay(request("POST", `${assistant}/preview`, remainder)),
      );
      const bookRemainder = {
        ...remainder,
        approvalHash: preview.approvalHash,
        confirmed: true,
        externalKey: randomUUID(),
      };
      const movements = await moves([funded.id, held.id]);
      const [returned, booked] = await Promise.all([
        reverse(pending, second.id),
        request("POST", `${assistant}/book`, bookRemainder),
      ]);
      expect(returned.statusCode, returned.body).toBe(200);
      if (booked.statusCode === 200) {
        expect(
          await okay(request("POST", `${assistant}/book`, bookRemainder)),
        ).toEqual(booked.json());
        expect(await moves([funded.id, held.id])).toHaveLength(
          movements.length + 2,
        );
      } else {
        expect(booked.statusCode, booked.body).toBe(409);
        expect(booked.json()).toMatchObject({
          error: { code: "SALES_ADVANCE_HELD" },
        });
        expect(await moves([funded.id, held.id])).toEqual(movements);
      }
      expect(await okay(request("POST", `${path}/book`, booking))).toEqual(
        result,
      );
    });
    it("links a previously posted F06 bank movement and protects its native correction path", async () => {
      const row = await order();
      const requestId = await advance(row);
      const { partnerId, chart } = await fixture.run(async (tx, scope) => ({
        partnerId: (
          await tx.salesAdvanceRequest.findUniqueOrThrow({
            where: { id: requestId },
          })
        ).partnerId,
        chart: await f06PostingAccounts(tx, scope),
      }));
      const incoming = {
        ...bank("100.00"),
        sourceReference: `TEST_F06%${randomUUID()}`,
      };
      const memo = f06TestBankMemo({ ...incoming, partnerId });
      const adjustment = {
        kind: "adjustment",
        date: valueDate,
        currency: "EUR",
        memo,
        lines: [
          { accountId: chart.bank, side: "debit", amount: "100.00" },
          { accountId: chart.advance, side: "credit", amount: "84.03" },
          { accountId: chart.tax, side: "credit", amount: "15.97" },
        ],
      };
      const future = "2999-01-01";
      await denied(
        confirm(requestId, { ...incoming, valueDate: future }),
        422,
        "FINANCE_ADVANCE_VALUE_DATE_IN_FUTURE",
      );
      await denied(
        request("POST", "/entries", { ...adjustment, date: future }, "viewer"),
        422,
        "FINANCE_ADVANCE_VALUE_DATE_IN_FUTURE",
      );
      const existing = await okay(
        request("POST", "/entries", adjustment, "viewer"),
      );
      await denied(
        request("POST", "/entries", adjustment, "viewer"),
        409,
        "FINANCE_ADVANCE_SOURCE_CONFLICT",
      );
      await denied(
        confirm(requestId, incoming),
        409,
        "FINANCE_ADVANCE_EXISTING_JOURNAL_REQUIRED",
      );
      const linked = {
        ...incoming,
        existingJournalId: existing.entryId as string,
      };
      const wrongAmount = { ...linked, amount: "101.00" };
      await denied(
        confirm(requestId, wrongAmount),
        409,
        "FINANCE_ADVANCE_JOURNAL_MISMATCH",
      );
      const receiptRow = await receipt(requestId, linked);
      expect(await receipt(requestId, linked)).toEqual(receiptRow);
      await assign(requestId, receiptRow.id);
      expect(await record(row)).toMatchObject({
        status: "held",
        effective: "100.00",
        available: "100.00",
      });
      await denied(
        request(
          "POST",
          `/entries/${existing.entryId}/reverse`,
          { reason: "synthetic duplicate path" },
          "viewer",
        ),
        409,
        "FINANCE_USE_VOID",
      );
      await denied(
        act(requestId, receiptRow.id, {
          kind: "reverse",
          requestKey: randomUUID(),
          valueDate: future,
          reversalReference: `TEST-F06-FUTURE-${randomUUID()}`,
        }),
        422,
        "FINANCE_ADVANCE_VALUE_DATE_IN_FUTURE",
      );
      expect(await okay(reverse(requestId, receiptRow.id))).toMatchObject({
        state: "reversed",
      });
      expect(await record(row)).toMatchObject({
        status: "held",
        effective: "0.00",
        available: "0.00",
      });
      const audit = await fixture.run(async (tx) => ({
        originals: await tx.financeJournalEntry.findMany({ where: { memo } }),
        stored: await tx.financeAdvanceReceipt.findUniqueOrThrow({
          where: { id: receiptRow.id },
        }),
        reversal: await tx.financeJournalEntry.findFirstOrThrow({
          where: { reversalOfId: existing.entryId as string },
        }),
      }));
      expect(audit.originals).toHaveLength(1);
      expect(audit.stored.journalEntryId).toBe(existing.entryId);
      expect(audit.originals[0]!.reversedById).toBe(audit.reversal.id);
      await denied(
        request("POST", "/entries", adjustment, "viewer"),
        409,
        "FINANCE_ADVANCE_SOURCE_CONFLICT",
      );
    });
  },
);
