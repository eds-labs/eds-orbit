import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  salesOrderRevisionListView,
  salesOrderRevisionPreviewView,
  salesOrderRevisionView,
  type SalesOrderRevisionInput,
} from "../../../packages/schemas/src/sales-order-revision.ts";
import { moveStock } from "../src/modules/inventory/contract.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
} from "../src/modules/sales/service.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.10 native order changes and cancellation",
  () => {
    type Actor = "owner" | "viewer" | "outsider";
    const cookies = new Map<Actor, string>();
    let app: Awaited<ReturnType<typeof buildServer>>;
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let issuerReleaseId: string;

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      app = await buildServer();
      fixture = await shippingFixture();
      issuerReleaseId = await fixture.run(async (tx, s) => {
        await moveStock(tx, s, fixture.itemId, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 60,
          reason: "Synthetic order-change test stock",
        });
        const issuer = await tx.financeIssuerRelease.create({
          data: {
            id: randomUUID(),
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            profileVersion: 1,
            approvedBy: s.userId,
            snapshot: {
              legalName: "Synthetic revision issuer",
              address: {
                street: "1 Test Lane",
                postalCode: "10115",
                city: "Berlin",
                country: "DE",
              },
            },
          },
        });
        return issuer.id;
      });
      for (const [index, actor] of (
        ["owner", "viewer", "outsider"] as const
      ).entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${80 + index}`,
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
      method: "GET" | "POST",
      path: string,
      payload?: object,
      {
        actor = "owner",
        projectId = fixture.projectId,
      }: {
        actor?: Actor;
        projectId?: string;
      } = {},
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}/finance/sales${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(actor)!,
        },
        payload,
      });
    }

    async function okay<T>(response: ReturnType<typeof request>): Promise<T> {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }

    async function denied(
      response: ReturnType<typeof request>,
      status: number,
      code: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      expect(result.json()).toMatchObject({ error: { code } });
    }

    async function newOrder() {
      const order = await fixture.run(async (tx, s) => {
        const initial = fixture.offerInput;
        const offer = await createOffer(tx, s, {
          ...initial,
          externalKey: randomUUID(),
          snapshot: {
            ...initial.snapshot,
            lines: [{ ...initial.snapshot.lines[0]!, quantity: 10 }],
          },
        });
        await acceptOffer(tx, s, offer.id);
        return createOrder(tx, s, offer.id);
      });
      return {
        ...order,
        path: `/orders/${order.id}`,
        lineId: order.lines[0]!.id,
      };
    }

    function reserve(path: string, lineId: string, quantity: number) {
      return okay(
        request("POST", path + "/reserve", {
          externalKey: randomUUID(),
          lines: [{ lineId, quantity }],
        }),
      );
    }

    function deliver(path: string, lineId: string, quantity: number) {
      return request("POST", path + "/deliver", {
        externalKey: randomUUID(),
        deliveredOn: "2026-12-12",
        lines: [{ lineId, quantity }],
      });
    }

    async function preview(path: string, input: SalesOrderRevisionInput) {
      const response = await request(
        "POST",
        path + "/revisions/preview",
        input,
      );
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      return salesOrderRevisionPreviewView.parse(response.json());
    }

    async function history(path: string) {
      return salesOrderRevisionListView.parse(
        await okay(request("GET", path + "/revisions?pageSize=1")),
      );
    }

    async function stock() {
      return fixture.run(async (tx) => {
        const { onHand, reserved } =
          await tx.financeStockItem.findUniqueOrThrow({
            where: { id: fixture.itemId },
          });
        return { onHand, reserved };
      });
    }

    it("cancels two of the four open units, keeps the six delivered units and replays its exact journal row", async () => {
      const { id, path, lineId, version } = await newOrder();
      const starting = await stock();
      await reserve(path, lineId, 10);
      const booked = await okay<{ id: string; lines: unknown }>(
        deliver(path, lineId, 6),
      );
      const invoice = await okay<{ id: string; snapshot: unknown }>(
        request("POST", `/deliveries/${booked.id}/issue`, {
          issuerReleaseId,
          issueDate: "2026-12-12",
          dueDate: "2027-01-11",
          confirmed: true,
        }),
      );
      expect(invoice.snapshot).toMatchObject({
        orderId: id,
        orderRevision: 1,
        lines: [{ lineId, quantity: 6, unitNet: "20.00" }],
        total: "142.80",
      });
      const partial = {
        kind: "cancellation",
        expectedVersion: version,
        reason: "Synthetic reduction requested by customer",
        lines: [{ lineId, quantity: 2 }],
      } as const;

      await denied(
        request("POST", path + "/revisions/preview", {
          ...partial,
          lines: [{ lineId, quantity: 5 }],
        }),
        409,
        "ORDER_CANCELLATION_EXCEEDS_OUTSTANDING",
      );
      await denied(
        request("POST", path + "/revisions/preview", {
          ...partial,
          kind: "amendment",
          lines: [{ lineId, unitNet: "30.00" }],
        }),
        409,
        "ORDER_CHANGE_PRICE_DELIVERED",
      );
      await denied(
        request("POST", path + "/revisions/preview", partial, {
          actor: "viewer",
        }),
        403,
        "FORBIDDEN",
      );
      await denied(
        request("POST", path + "/revisions/preview", partial, {
          projectId: fixture.otherProjectId,
        }),
        404,
        "NOT_FOUND",
      );
      expect(await history(path)).toMatchObject({ total: 0, items: [] });

      const candidate = await preview(path, {
        ...partial,
        lines: [...partial.lines],
      });
      expect(candidate).toMatchObject({
        expectedVersion: version,
        previousRevision: 1,
        revision: 2,
        reason: partial.reason,
        beforeTotals: { net: "200.00", tax: "38.00", gross: "238.00" },
        afterTotals: { net: "160.00", tax: "30.40", gross: "190.40" },
        lines: [
          {
            lineId,
            reservationReleased: 2,
            before: {
              ordered: 10,
              delivered: 6,
              canceled: 0,
              reserved: 4,
              open: 4,
            },
            after: {
              ordered: 10,
              delivered: 6,
              canceled: 2,
              reserved: 2,
              open: 2,
            },
          },
        ],
      });
      expect(await history(path)).toMatchObject({ total: 0, items: [] });
      expect(await stock()).toEqual({
        onHand: starting.onHand - 6,
        reserved: starting.reserved + 4,
      });
      const approval = {
        ...partial,
        externalKey: randomUUID(),
        approvalHash: candidate.approvalHash,
        confirmed: true,
      };
      const [first, repeated] = await Promise.all([
        okay(request("POST", path + "/revisions", approval)),
        okay(request("POST", path + "/revisions", approval)),
      ]);
      const row = salesOrderRevisionView.parse(first);
      expect(repeated).toEqual(row);
      const recordPath = `/records/order/${id}`;
      expect(await okay(request("GET", recordPath))).toMatchObject({
        netValue: { amount: "160.00", currency: "EUR", basis: "net" },
        orderTotals: { currency: "EUR", net: "160.00", tax: "30.40", gross: "190.40" },
      });
      await denied(request("GET", recordPath, undefined, { actor: "viewer" }), 403, "FORBIDDEN");
      await denied(request("GET", recordPath, undefined, { projectId: fixture.otherProjectId }), 404, "NOT_FOUND");
      expect(await history(path)).toEqual({
        items: [row],
        page: 1,
        pageSize: 1,
        total: 1,
      });
      await denied(
        request("POST", path + "/revisions", {
          ...approval,
          reason: "Synthetic unrelated cancellation",
        }),
        409,
        "RETRY_CONFLICT",
      );
      await denied(
        request("POST", path + "/revisions", {
          ...approval,
          externalKey: randomUUID(),
        }),
        409,
        "ORDER_VERSION_CONFLICT",
      );
      await denied(
        request("GET", path + "/revisions", undefined, { actor: "outsider" }),
        404,
        "NOT_FOUND",
      );
      await denied(
        request("GET", path + "/revisions", undefined, { actor: "viewer" }),
        403,
        "FORBIDDEN",
      );
      await denied(
        request("POST", path + "/revisions", approval, { actor: "viewer" }),
        403,
        "FORBIDDEN",
      );
      expect(await stock()).toEqual({
        onHand: starting.onHand - 6,
        reserved: starting.reserved + 2,
      });
      await fixture.run(async (tx) => {
        expect(
          await tx.financeStockMovement.findMany({
            where: { reason: id, kind: "cancellation" },
            select: { delta: true, reservedDelta: true },
          }),
        ).toEqual([{ delta: 0, reservedDelta: -2 }]);
        expect(
          await tx.financeDelivery.findUniqueOrThrow({
            where: { id: booked.id },
          }),
        ).toMatchObject({ orderRevision: 1, lines: booked.lines });
      });
      expect(
        await okay(request("GET", `/invoices/${invoice.id}`)),
      ).toMatchObject({ snapshot: invoice.snapshot });
      expect(await okay(request("GET", path))).toMatchObject({
        version: version + 1,
        orderRevision: 2,
        status: "open",
        lines: [{ id: lineId, delivered: 6, canceled: 2, outstanding: 2 }],
      });
    });

    it("serializes delivery with a reviewed partial cancellation without double releasing a reservation", async () => {
      const { id, path, lineId, version } = await newOrder();
      const starting = await stock();
      await reserve(path, lineId, 10);
      await okay(deliver(path, lineId, 6));
      const change: SalesOrderRevisionInput = {
        kind: "cancellation",
        expectedVersion: version,
        reason: "Synthetic concurrent cancellation",
        lines: [{ lineId, quantity: 2 }],
      };
      const { approvalHash } = await preview(path, change);
      const [dispatch, cancellation] = await Promise.all([
        deliver(path, lineId, 4),
        request("POST", path + "/revisions", {
          ...change,
          approvalHash,
          externalKey: randomUUID(),
          confirmed: true,
        }),
      ]);
      expect([dispatch.statusCode, cancellation.statusCode].sort()).toEqual([
        200, 409,
      ]);
      const canceled = cancellation.statusCode === 200;
      if (canceled) {
        expect(dispatch.json()).toMatchObject({
          error: { code: "QUANTITY_NOT_RESERVED" },
        });
      } else {
        expect([
          "ORDER_CANCELLATION_EXCEEDS_OUTSTANDING",
          "ORDER_REVISION_CLOSED",
          "ORDER_REVISION_APPROVAL_CHANGED",
          "ORDER_VERSION_CONFLICT",
        ]).toContain(cancellation.json().error.code);
      }
      const result = await okay(request("GET", path));
      expect(result).toMatchObject({
        lines: [
          {
            id: lineId,
            delivered: canceled ? 6 : 10,
            canceled: canceled ? 2 : 0,
            reserved: canceled ? 2 : 0,
            outstanding: canceled ? 2 : 0,
          },
        ],
      });
      const movements = await fixture.run((tx) =>
        tx.financeStockMovement.findMany({
          where: { reason: id, kind: "cancellation" },
          select: { delta: true, reservedDelta: true },
        }),
      );
      expect(movements).toEqual(
        canceled ? [{ delta: 0, reservedDelta: -2 }] : [],
      );
      expect(await history(path)).toMatchObject({ total: canceled ? 1 : 0 });
      expect(await stock()).toEqual({
        onHand: starting.onHand - (canceled ? 6 : 10),
        reserved: starting.reserved + (canceled ? 2 : 0),
      });
    });

    it("rechecks a valid cancellation after a delivery and rejects stock fractions even before reserving", async () => {
      const { id, path, lineId, version } = await newOrder();
      const starting = await stock();
      const change: SalesOrderRevisionInput = {
        kind: "cancellation",
        expectedVersion: version,
        reason: "Synthetic quantity recheck",
        lines: [{ lineId, quantity: 2 }],
      };
      await denied(
        request("POST", path + "/revisions/preview", {
          ...change,
          lines: [{ lineId, quantity: "0.5" }],
        }),
        422,
        "NONREPRESENTABLE_INTEGER_BASE_QUANTITY",
      );
      await reserve(path, lineId, 10);
      const reviewed = await preview(path, change);
      await okay(deliver(path, lineId, 1));
      await denied(
        request("POST", path + "/revisions", {
          ...change,
          externalKey: randomUUID(),
          approvalHash: reviewed.approvalHash,
          confirmed: true,
        }),
        409,
        "ORDER_REVISION_APPROVAL_CHANGED",
      );
      const refreshed = await preview(path, change);
      expect(refreshed.approvalHash).not.toBe(reviewed.approvalHash);
      expect(refreshed.lines[0]).toMatchObject({
        before: { delivered: 1, open: 9, reserved: 9 },
        after: { delivered: 1, canceled: 2, open: 7, reserved: 7 },
      });
      expect(await history(path)).toMatchObject({ total: 0 });
      expect(await stock()).toEqual({
        onHand: starting.onHand - 1,
        reserved: starting.reserved + 9,
      });
      expect(
        await fixture.run((tx) =>
          tx.financeStockMovement.count({
            where: { reason: id, kind: "cancellation" },
          }),
        ),
      ).toBe(0);
    });

    it("normalizes the revision history of a legacy order with a localized stored price", async () => {
      const legacyPrice = "1.200,50";
      const offer = await fixture.run((tx, s) => {
        const { companyId, snapshot } = fixture.offerInput;
        return tx.financeSaleOffer.create({
          data: {
            id: randomUUID(),
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            companyId,
            externalKey: randomUUID(),
            revision: 1,
            acceptedAt: new Date("2026-11-30"),
            acceptedBy: s.userId,
            snapshot: {
              ...snapshot,
              lines: [{ ...snapshot.lines[0]!, unitNet: legacyPrice }],
            },
          },
          select: { id: true },
        });
      });
      const order = await okay<{
        id: string;
        version: number;
        lines: { id: string; unitNet: string }[];
      }>(request("POST", `/offers/${offer.id}/order`));
      const path = `/orders/${order.id}`;
      const line = order.lines[0]!;
      expect(line.unitNet).toBe(legacyPrice);
      const change: SalesOrderRevisionInput = {
        kind: "amendment",
        expectedVersion: order.version,
        reason: "Synthetic adjustment on legacy order",
        lines: [{ lineId: line.id, openQuantity: 1 }],
      };
      const reviewed = await preview(path, change);
      const delta = {
        lineId: line.id,
        before: { open: 2, unitNet: "1200.50" },
        after: { open: 1, unitNet: "1200.50" },
      };
      expect(reviewed).toMatchObject({
        beforeTotals: { net: "2401.00" },
        afterTotals: { net: "1200.50" },
        lines: [delta],
      });
      const approval = {
        ...change,
        externalKey: randomUUID(),
        approvalHash: reviewed.approvalHash,
        confirmed: true,
      };
      const submit = () => okay(request("POST", path + "/revisions", approval));
      const saved = salesOrderRevisionView.parse(await submit());
      expect(saved).toMatchObject({ revision: 2, lines: [delta] });
      expect(await submit()).toEqual(saved);
      expect(await history(path)).toMatchObject({ total: 1, items: [saved] });

      await okay(request("POST", path + "/cancel", { lineId: line.id }));
      expect(await history(path)).toMatchObject({
        total: 2,
        items: [
          {
            revision: 3,
            kind: "cancellation",
            lines: [
              {
                lineId: line.id,
                before: { open: 1, unitNet: "1200.50" },
                after: { open: 0, unitNet: "1200.50" },
              },
            ],
          },
        ],
      });
      expect(
        await fixture.run((tx) =>
          tx.financeSaleLine.findUniqueOrThrow({
            where: { id: line.id },
            select: { unitNet: true },
          }),
        ),
      ).toEqual({ unitNet: legacyPrice });
    });
  },
);
