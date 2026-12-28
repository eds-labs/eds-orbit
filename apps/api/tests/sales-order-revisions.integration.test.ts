import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  salesOrderRevisionListView,
  salesOrderRevisionPreviewView,
  salesOrderRevisionView,
  type SalesOrderRevisionInput,
} from "../../../packages/schemas/src/sales-order-revision.ts";
import { createStockItem, moveStock } from "../src/modules/inventory/contract.ts";
import { updateSalesDiscountRule } from "../src/modules/sales/discount-approvals.ts";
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
      method: "GET" | "POST" | "PUT",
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

    async function newOrder(discountBasisPoints?: number) {
      const order = await fixture.run(async (tx, s) => {
        const initial = fixture.offerInput;
        const offer = await createOffer(tx, s, {
          ...initial,
          externalKey: randomUUID(),
          snapshot: {
            ...initial.snapshot,
            lines: [{ ...initial.snapshot.lines[0]!, quantity: 10, discountBasisPoints }],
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


    async function nativeOrder() {
      const { customerId, paymentMethodId } = await fixture.run(async (tx, s) => {
        const scope = { projectId: s.projectId, workspaceId: s.workspaceId };
        const company = await tx.crmCompany.findUniqueOrThrow({
          where: { id: fixture.companies.customerA!.id },
        });
        const customer = await tx.salesCustomerProfile.upsert({
          where: { projectId_partnerId: { projectId: s.projectId, partnerId: company.counterpartyId! } },
          create: { ...scope, id: randomUUID(), partnerId: company.counterpartyId!, number: 881 },
          update: {},
        });
        const method = await tx.financePaymentCondition.create({
          data: { ...scope, id: randomUUID(), kind: "method", code: `REV-${randomUUID().slice(0, 8).toUpperCase()}`, name: "Synthetic transfer" },
        });
        return { customerId: customer.id, paymentMethodId: method.id };
      });
      const { id } = await okay<{ id: string }>(request("POST", "/order-drafts/save-and-release", {
        requestId: randomUUID(),
        draft: {
          id: randomUUID(),
          customerId,
          currency: "EUR",
          address: {
            street: "Original Street 10",
            postalCode: "10115",
            city: "Berlin",
            countryCode: "DE",
          },
          lines: [{
            id: randomUUID(),
            description: "Synthetic physical goods",
            quantity: 10,
            unit: "piece",
            unitNet: "20.00",
            itemId: fixture.itemId,
            taxBasisPoints: 1900,
          }],
        },
      }));
      const path = `/orders/${id}`;
      const order = await okay<{
        version: number;
        lines: { id: string; reserved: number }[];
      }>(request("GET", path));
      return { id, path, ...order, lineId: order.lines[0]!.id, paymentMethodId };
    }

    it("saves a released order in one step and reconciles totals, additions, removals and reservations", async () => {
      const { id, path, lineId, version, paymentMethodId } = await nativeOrder();
      const confirmation = await okay<{ id: string }>(request("POST", path + "/confirmations", {
        expectedRevision: version, issuerReleaseId, confirmed: true,
      }));
      const pdf = () => request("GET", `/order-confirmations/${confirmation.id}/pdf`);
      const originalPdf = await pdf();
      expect(originalPdf.statusCode).toBe(200);
      const starting = await stock();
      const direct = {
        expectedVersion: version,
        externalKey: randomUUID(),
        lines: [{ lineId, openQuantity: 12, unitNet: "25.00" }],
        addedLines: [{
          id: randomUUID(), description: "Synthetic additional service",
          quantity: 2, unit: "hour", unitNet: "15.00", taxBasisPoints: 1900,
        }],
        shippingAddress: {
          street: "Updated Dock 9", postalCode: "20095", city: "Hamburg", countryCode: "DE",
        },
        paymentMethodId,
      };
      await denied(request("POST", path + "/revisions/save", direct, { actor: "viewer" }), 403, "FORBIDDEN");
      await denied(request("POST", path + "/revisions/save", direct, {
        projectId: fixture.otherProjectId,
      }), 404, "NOT_FOUND");
      const [first, repeated] = await Promise.all([
        okay(request("POST", path + "/revisions/save", direct)),
        okay(request("POST", path + "/revisions/save", direct)),
      ]);
      expect(repeated).toEqual(first);
      expect(first).toMatchObject({
        afterTotals: { net: "330.00", tax: "62.70", gross: "392.70" },
      });
      const amended = await okay<{
        version: number; status: string;
        lines: { id: string; description: string; reserved: number }[];
      }>(request("GET", path));
      expect(amended.status).toBe("open");
      expect(amended.lines[0]).toMatchObject({ id: lineId, reserved: 12 });
      expect(await stock()).toEqual({ ...starting, reserved: starting.reserved + 2 });
      expect(await okay(request("GET", `/records/order/${id}`))).toMatchObject({
        state: "open",
        paymentConditions: { method: { id: paymentMethodId } },
        documentAddresses: { shipping: { city: "Hamburg" } },
      });
      expect((await pdf()).rawPayload.equals(originalPdf.rawPayload)).toBe(true);
      const added = amended.lines.find(({ description }) => description === "Synthetic additional service");
      expect(added).toBeDefined();
      const reduction = {
        expectedVersion: amended.version,
        externalKey: randomUUID(),
        lines: [{ lineId, openQuantity: 5 }, { lineId: added!.id, remove: true }],
      };
      const redistribution = "/stock-redistribution";
      expect(await okay(request("GET", redistribution))).toEqual({ enabled: false, version: 0 });
      await denied(request("PUT", redistribution, { enabled: true, version: 0 }, { actor: "viewer" }), 403, "FORBIDDEN");
      const enabled = await okay<{ enabled: boolean; version: number }>(request("PUT", redistribution, { enabled: true, version: 0 }));
      try {
        expect(await okay(request("POST", path + "/revisions/save", reduction))).toMatchObject({
          afterTotals: { net: "125.00", tax: "23.75", gross: "148.75" },
        });
        await okay(request("POST", path + "/revisions/save", reduction));
        const queued = await fixture.run((tx, s) => tx.entity.findMany({
          where: { workspaceId: s.workspaceId, projectId: s.projectId, kind: "sales_stock_redistribution",
            data: { path: ["orderId"], equals: id } },
        }));
        expect(queued.map(({ data }) => data)).toMatchObject([{
          reason: "revision", status: "queued", excluded: [lineId],
          remaining: [{ stockItemId: fixture.itemId, quantity: 7 }],
        }]);
      } finally {
        await okay(request("PUT", redistribution, { enabled: false, version: enabled.version }));
      }
      expect(await stock()).toEqual({ ...starting, reserved: starting.reserved - 5 });
      expect(await history(path)).toMatchObject({ total: 2 });
      expect(await okay(request("POST", path + "/revisions/save", direct))).toEqual(first);
    });



    it("recalculates freight on a shipping method change without reserving or duplicating the charge", async () => {
      const { id, path, version } = await nativeOrder();
      const methods = await fixture.run(async (tx, s) => {
        const scope = { projectId: s.projectId, workspaceId: s.workspaceId };
        const sender = await tx.logisticsSenderProfile.create({
          data: {
            ...scope, id: randomUUID(), code: "REVISION-WAREHOUSE", name: "Synthetic dispatch",
            address: { name: "Synthetic dispatch", street: "1 Test Lane", postalCode: "10115", city: "Berlin", country: "DE" },
          },
        });
        const carrier = await tx.logisticsCarrier.create({
          data: { ...scope, id: randomUUID(), code: "REVISION-CARRIER", name: "Synthetic carrier" },
        });
        const account = await tx.logisticsCarrierAccount.create({
          data: {
            ...scope, id: randomUUID(), code: "REVISION-ACCOUNT", name: "Synthetic carrier account",
            carrierId: carrier.id, environment: "manual", productCodes: ["standard"],
          },
        });
        const methods = [];
        for (const [index, baseAmount] of ["6.00", "12.00"].entries()) {
          methods.push(await tx.logisticsShippingMethod.create({
            data: {
              ...scope, id: randomUUID(), code: `REVISION-${index}`, name: `Synthetic carrier ${index}`,
              type: "standard", senderProfileId: sender.id, accountId: account.id, productCode: "standard",
              baseAmount, baseCurrency: "EUR",
            },
          }));
        }
        return methods;
      });
      const starting = await stock();
      for (const [index, method] of methods.entries()) {
        expect(await okay(request("POST", path + "/revisions/save", {
          expectedVersion: version + index,
          externalKey: randomUUID(),
          lines: [],
          shippingMethodId: method.id,
        }))).toMatchObject({
          afterTotals: index === 0
            ? { net: "206.00", tax: "39.14", gross: "245.14" }
            : { net: "212.00", tax: "40.28", gross: "252.28" },
        });
        const record = await okay<{ lines: { shippingCharge?: true; reserved?: number }[] }>(
          request("GET", `/records/order/${id}`),
        );
        expect(record.lines.filter(({ shippingCharge }) => shippingCharge)).toEqual([
          expect.objectContaining({ reserved: 0 }),
        ]);
      }
      expect(await okay(request("POST", path + "/revisions/save", {
        expectedVersion: version + 2,
        externalKey: randomUUID(),
        lines: [],
        shippingMethodId: null,
      }))).toMatchObject({ afterTotals: { net: "200.00", tax: "38.00", gross: "238.00" } });
      expect(await stock()).toEqual(starting);
      expect(await fixture.run((tx) =>
        tx.financeSaleLine.findMany({ where: { orderId: id, itemId: null } }),
      )).toMatchObject([{ canceled: expect.anything() }]);
    });

    it("locks the confirmed pick selection and shipping fields while keeping unrelated changes editable", async () => {
      const { id, path, lineId, version, paymentMethodId } = await nativeOrder();
      const lines = [{ lineId, quantity: 6 }];
      const preview = await okay<{ previewToken: string }>(
        request("POST", path + "/pick-list/preview", { lines }),
      );
      const { id: confirmationId } = await okay<{ id: string }>(
        request("POST", path + "/pick-list/confirm", {
          requestId: randomUUID(), previewToken: preview.previewToken, lines,
        }),
      );
      const before = await stock();
      const direct = { expectedVersion: version, externalKey: randomUUID() };
      await denied(request("POST", path + "/revisions/save", {
        ...direct, lines: [{ lineId, openQuantity: 5 }],
      }), 409, "ORDER_PICK_LINE_LOCKED");
      await denied(request("POST", path + "/revisions/save", {
        ...direct, lines: [],
        shippingAddress: {
          street: "Different Dock 11", postalCode: "20095", city: "Hamburg", countryCode: "DE",
        },
      }), 409, "ORDER_PICK_HEADER_LOCKED");
      expect(await stock()).toEqual(before);
      expect(await history(path)).toMatchObject({ total: 0 });
      expect(await okay(request("POST", path + "/revisions/save", {
        ...direct, lines: [], paymentMethodId,
      }))).toMatchObject({ afterConditions: { paymentConditions: { method: { id: paymentMethodId } } } });
      expect(await okay(request("GET", path + "/pick-list/active"))).toMatchObject({
        active: { id: confirmationId, lines: [{ lineId, quantity: 6 }] },
      });
      expect(await okay(request("POST", path + "/pick-list/cancel", { confirmationId })))
        .toMatchObject({ active: null });
      const current = await okay<{ version: number }>(request("GET", path));
      expect(await okay(request("POST", path + "/revisions/save", {
        expectedVersion: current.version,
        externalKey: randomUUID(),
        lines: [{ lineId, openQuantity: 5 }],
      }))).toMatchObject({ afterTotals: { net: "100.00" } });
      expect(await stock()).toEqual({ ...before, reserved: before.reserved - 5 });
      expect(await okay(request("GET", `/records/order/${id}`))).toMatchObject({
        state: "open", orderChangeAvailable: true,
      });
    });

    it("keeps historical invoice inputs intact after a partial delivery", async () => {
      const { path, lineId, version } = await nativeOrder();
      const payload = {
        externalKey: randomUUID(),
        deliveredOn: "2026-12-12",
        lines: [{ lineId, quantity: 6 }],
      };
      const booked = await okay<{ id: string; lines: unknown }>(request("POST", path + "/deliver", payload));
      await denied(request("POST", path + "/revisions/save", {
        expectedVersion: version,
        externalKey: randomUUID(),
        lines: [{ lineId, openQuantity: 5 }],
      }), 409, "ORDER_VERSION_CONFLICT");
      expect(await okay(request("POST", path + "/deliver", payload))).toEqual(booked);
      const current = await okay<{ version: number }>(request("GET", path));
      expect(current.version).toBe(version + 1);
      const invoiceInput = {
        issuerReleaseId, issueDate: "2026-12-12", dueDate: "2027-01-11", confirmed: true,
      };
      const direct = {
        expectedVersion: current.version,
        externalKey: randomUUID(),
        lines: [{ lineId, unitNet: "25.00" }],
      };
      await denied(
        request("POST", path + "/revisions/save", direct),
        409,
        "ORDER_CHANGE_PRICE_DELIVERED",
      );
      const invoice = await okay<{ snapshot: unknown }>(request(
        "POST", `/deliveries/${booked.id}/issue`, invoiceInput,
      ));
      expect(invoice.snapshot).toMatchObject({
        lines: [{ lineId, quantity: 6, unitNet: "20.00" }],
        total: "142.80",
      });
      expect((await okay<{ lines: unknown[] }>(request("GET", path))).lines[0])
        .toMatchObject({ id: lineId, delivered: 6, unitNet: "20.00" });
    });

    it("retaxes a separate open position after a destination change and preserves the booked position", async () => {
      const { customer, item, method } = await fixture.run(async (tx, scope) => {
        const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
        const company = await tx.crmCompany.findUniqueOrThrow({
          where: { id: fixture.companies.customerA!.id },
        });
        const partnerId = company.counterpartyId!;
        const customer = await tx.salesCustomerProfile.upsert({
          where: { projectId_partnerId: { projectId: scope.projectId, partnerId } },
          create: { ...tenant, id: randomUUID(), partnerId, number: 881 },
          update: {},
        });
        const item = await createStockItem(tx, scope, {
          sku: `REV-TAX-${randomUUID()}`, variant: "Synthetic jurisdiction item",
          location: "Test warehouse", unit: "piece",
        });
        await moveStock(tx, scope, item.id, {
          externalKey: randomUUID(), kind: "receipt", delta: 2,
          reason: "Synthetic revision stock receipt",
        });
        const { id: taxClassId } = await tx.erpTaxClass.create({
          data: { ...tenant, id: randomUUID(), code: "REVISION-VAT", name: "Synthetic VAT rates" },
        });
        await tx.erpTaxClassRate.createMany({ data: [
          { ...tenant, id: randomUUID(), taxClassId, countryCode: "DE", basisPoints: 1900, effectiveFrom: new Date("2026-01-01") },
          { ...tenant, id: randomUUID(), taxClassId, countryCode: "AT", basisPoints: 2000, effectiveFrom: new Date("2026-01-01") },
        ] });
        const { articleId } = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: item.id },
          select: { articleId: true },
        });
        await tx.inventoryArticle.update({ where: { id: articleId }, data: { taxClassId } });
        const sender = await tx.logisticsSenderProfile.create({ data: {
          ...tenant, id: randomUUID(), code: "REVISION-AT-SENDER", name: "Synthetic dispatch",
          address: { name: "Synthetic dispatch", street: "1 Test Lane", postalCode: "1010", city: "Vienna", country: "AT" },
        } });
        const carrier = await tx.logisticsCarrier.create({ data: {
          ...tenant, id: randomUUID(), code: "REVISION-AT-CARRIER", name: "Synthetic carrier",
        } });
        const account = await tx.logisticsCarrierAccount.create({ data: {
          ...tenant, id: randomUUID(), code: "REVISION-AT-ACCOUNT", name: "Synthetic carrier account",
          carrierId: carrier.id, environment: "manual", productCodes: ["standard"],
        } });
        const method = await tx.logisticsShippingMethod.create({ data: {
          ...tenant, id: randomUUID(), code: "REVISION-AT-METHOD", name: "Synthetic standard",
          type: "standard", senderProfileId: sender.id, accountId: account.id, productCode: "standard",
          baseAmount: "6.00", baseCurrency: "EUR",
        } });
        return { customer, item, method };
      });


      const address = { street: "Original Street", postalCode: "10115", city: "Berlin", countryCode: "DE" };
      const { id } = await okay<{ id: string }>(request("POST", "/order-drafts/save-and-release", {
        requestId: randomUUID(),
        destinationKind: "delivery",
        draft: {
          id: randomUUID(), customerId: customer.id, currency: "EUR", address,
          terms: { shippingAddress: "billing" },
          taxContext: {
            on: new Date().toISOString().slice(0, 10), automatic: true,
            dispatchCountry: "DE", countryCode: "DE", treatment: "taxable",
          },
          lines: ["First position", "Second position"].map((description) => ({
            id: randomUUID(), itemId: item.id, description, unit: "piece",
            quantity: 1, unitNet: "20.00", taxBasisPoints: 1900,
          })),
        },
      }));
      const path = `/orders/${id}`;
      const opened = await okay<{ version: number; lines: [{ id: string }, { id: string }] }>(request("GET", path));
      const [first, second] = opened.lines;
      const delivery = await okay<{ id: string }>(deliver(path, first.id, 1));
      const deliveryPath = `/records/delivery/${delivery.id}`;
      const historical = await okay(request("GET", deliveryPath));
      expect(historical).toMatchObject({
        deliveryDestination: { kind: "delivery", country: "DE" },
        documentAddresses: { shipping: { countryCode: "DE" } },
      });
      expect(await okay(request("POST", path + "/revisions/save", {
        expectedVersion: opened.version + 1, externalKey: randomUUID(),
        lines: [], shippingMethodId: method.id,
        shippingAddress: { street: "New Street", postalCode: "1010", city: "Vienna", countryCode: "AT" },
      }))).toMatchObject({
        beforeTotals: { net: "40.00", tax: "7.60", gross: "47.60" },
        afterTotals: { net: "46.00", tax: "9.00", gross: "55.00" },
      });
      expect(await okay(request("GET", path))).toMatchObject({
        destination: { kind: "delivery", country: "AT" },
        lines: [
          { id: first.id, delivered: 1, taxBasisPoints: 1900 },
          { id: second.id, reserved: 1, taxBasisPoints: 2000 },
          { taxBasisPoints: 2000, unitNet: "6.00" },
        ],
      });
      expect(await okay(request("GET", deliveryPath))).toEqual(historical);
    });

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
        expectedVersion: version + 1,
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
        expectedVersion: version + 1,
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
        version: version + 2,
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
        expectedVersion: version + 1,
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
        "ORDER_VERSION_CONFLICT",
      );
      const refreshed = await preview(path, { ...change, expectedVersion: version + 1 });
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

    it("applies the same approval rule to additional quantities on discounted positions", async () => {
      const { path, lineId, version } = await newOrder(1500);
      const configured = await fixture.run((tx, scope) => updateSalesDiscountRule(tx, scope, {
        expectedVersion: 0,
        thresholdBasisPoints: 1000,
      }));
      try {
        const amendment = {
          expectedVersion: version,
          lines: [{ lineId, openQuantity: 11 }],
        };
        await denied(request("POST", path + "/revisions/preview", {
          ...amendment, kind: "amendment", reason: "Synthetic increase",
        }), 409, "SALES_DISCOUNT_APPROVAL_REQUIRED");
        await denied(request("POST", path + "/revisions/save", {
          ...amendment, externalKey: randomUUID(),
        }), 409, "SALES_DISCOUNT_APPROVAL_REQUIRED");
        expect(await history(path)).toMatchObject({ total: 0 });
        const reduced = await preview(path, {
          kind: "amendment",
          expectedVersion: version,
          lines: [{ lineId, openQuantity: 9 }],
          reason: "Synthetic reduction",
        });
        expect(reduced.lines[0]).toMatchObject({ after: { open: 9, unitNet: "17.00" } });
      } finally {
        await fixture.run((tx, scope) => updateSalesDiscountRule(tx, scope, {
          expectedVersion: configured.version,
          thresholdBasisPoints: null,
        }));
      }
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
      expect(await preview(path, {
        ...change, expectedVersion: order.version + 1,
        lines: [{ lineId: line.id, unitNet: "1250.00" }],
      })).toMatchObject({
        afterTotals: { net: "1250.00" },
        lines: [{ lineId: line.id, after: { unitNet: "1250.00" } }],
      });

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
