import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import type { SalesOrderConfirmation } from "../../../packages/schemas/src/sales-order-confirmation.ts";
import type {
  SalesOrderRevision,
  SalesOrderRevisionInput,
  SalesOrderRevisionPreview,
} from "../../../packages/schemas/src/sales-order-revision.ts";
import { readOrderSource } from "../src/modules/sales/operations-context.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
} from "../src/modules/sales/service.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.09 Sales order confirmation archive",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    const actors = ["owner", "viewer", "outsider"] as const;
    type Actor = (typeof actors)[number];
    const cookies = new Map<Actor, string>();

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
      await authDb.project.update({
        where: { id: fixture.projectId },
        data: { language: "de", contentLanguages: ["de", "en"] },
      });
      for (const [index, actor] of actors.entries()) {
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${65 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: {
            email: fixture.people[actor]!.email,
            password: fixture.people[actor]!.password,
          },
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

    function call(
      method: "GET" | "POST",
      path: string,
      options: { payload?: object; actor?: Actor; projectId?: string } = {},
    ) {
      return app.inject({
        method,
        url: `/api/projects/${options.projectId ?? fixture.projectId}/finance/sales${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(options.actor ?? "owner")!,
        },
        payload: options.payload,
      });
    }

    async function okay<T>(request: ReturnType<typeof call>): Promise<T> {
      const response = await request;
      expect(response.statusCode, response.body).toBe(200);
      return response.json();
    }

    async function fail(
      request: ReturnType<typeof call>,
      status: number,
      code: string,
    ) {
      const response = await request;
      expect(response.statusCode, response.body).toBe(status);
      expect(response.json()).toMatchObject({ error: { code } });
    }

    async function approveRevision(path: string, change: SalesOrderRevisionInput) {
      const { approvalHash } = await okay<SalesOrderRevisionPreview>(
        call("POST", path + "/revisions/preview", { payload: change }),
      );
      return okay<SalesOrderRevision>(
        call("POST", path + "/revisions", {
          payload: {
            ...change,
            approvalHash,
            externalKey: randomUUID(),
            confirmed: true,
          },
        }),
      );
    }

    function seed(recipientName = "Historischer Käufer", withShipping = false) {
      return fixture.run(async (tx, s) => {
        const termId = randomUUID();
        await tx.financePaymentCondition.create({
          data: {
            id: termId,
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            kind: "term",
            code: `AB-${termId.slice(0, 7).toUpperCase()}`,
            name: "30 Tage Netto",
            dueDays: 30,
          },
        });
        const issuerReleaseId = randomUUID();
        await tx.financeIssuerRelease.create({
          data: {
            id: issuerReleaseId,
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            snapshot: {
              legalName: "Freigegebener Aussteller",
              address: {
                street: "Alte Allee 4",
                postalCode: "12345",
                city: "Berlin",
                country: "DE",
              },
              bankAccounts: [],
              contact: "Auftragsservice",
            },
            profileVersion: 1,
            approvedBy: s.userId,
          },
        });
        const shippingMethodId = withShipping ? randomUUID() : undefined;
        if (shippingMethodId) {
          const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
          const sender = await tx.logisticsSenderProfile.create({
            data: {
              ...tenant,
              id: randomUUID(),
              code: `AB-${shippingMethodId.slice(0, 8).toUpperCase()}`,
              name: "Synthetic dispatch",
              address: {
                name: "Synthetic dispatch",
                street: "Alte Allee 4",
                postalCode: "12345",
                city: "Berlin",
                country: "DE",
              },
            },
          });
          await tx.logisticsShippingMethod.create({
            data: {
              ...tenant,
              id: shippingMethodId,
              code: `AB-${shippingMethodId.slice(0, 8).toUpperCase()}`,
              name: "Synthetic pickup",
              type: "pickup",
              senderProfileId: sender.id,
            },
          });
        }
        const source = fixture.offerInput;
        const lineId = randomUUID();
        const offer = await createOffer(tx, s, {
          companyId: source.companyId,
          revision: 1,
          externalKey: `AB-TEST-${randomUUID()}`,
          paymentConditions: { termId },
          deliverySelection: {
            shippingMethodId,
            deliveryTerms: "Frei Empfänger",
            dispatchInstructions: "Interne Packanweisung bleibt privat",
          },
          snapshot: {
            ...source.snapshot,
            contentLanguage: "de",
            recipient: {
              name: recipientName,
              address: "Musterstraße 8\n12345 Berlin",
              country: "DE",
            },
            destination: { kind: "delivery", country: "DE" },
            lines: [
              {
                id: lineId,
                description: "Historische Beratung",
                unit: "hour",
                quantity: "1.5",
                unitNet: "80.00",
                discountBasisPoints: 2500,
                taxBasisPoints: 1900,
              },
            ],
          },
        });
        // Legacy offers have no explicit managed release before acceptance.
        await acceptOffer(tx, s, offer.id);
        const order = await createOrder(tx, s, offer.id, undefined, {
          yourReference: "MB / 17",
          customerPurchaseOrderNumber: "PO-00219",
        });
        return { order, issuerReleaseId, offer, termId, lineId, shippingMethodId };
      });
    }

    it("issues once for a legacy order baseline and reopens the exact archive after master and operational changes", async () => {
      const { order, issuerReleaseId, offer, termId, lineId } = await seed();
      const history = `/orders/${order.id}/confirmations`;
      const payload = { expectedRevision: 1, issuerReleaseId, confirmed: true };
      const [first, retry] = await Promise.all([
        okay<SalesOrderConfirmation>(call("POST", history, { payload })),
        okay<SalesOrderConfirmation>(call("POST", history, { payload })),
      ]);
      expect(retry).toEqual(first);
      expect(first).toMatchObject({
        orderId: order.id,
        orderRevision: 1,
        issuerReleaseId,
        snapshot: {
          orderReference: order.externalKey,
          customerReferences: {
            yourReference: "MB / 17",
            customerPurchaseOrderNumber: "PO-00219",
          },
          issuer: { legalName: "Freigegebener Aussteller" },
          recipient: {
            name: "Historischer Käufer",
            address: "Musterstraße 8\n12345 Berlin",
          },
          sourceOffer: {
            id: offer.id,
            externalKey: offer.externalKey,
            revision: 1,
          },
          destination: { kind: "delivery", country: "DE" },
          deliveryTerms: "Frei Empfänger",
          paymentConditions: {
            term: { id: termId, name: "30 Tage Netto", dueDays: 30 },
          },
          lines: [
            {
              lineId: order.lines[0]!.id,
              sourceLineId: lineId,
              quantity: "1.5",
              unitCode: "hour",
              unitNet: "60.00",
              net: "90.00",
              tax: "17.10",
              gross: "107.10",
            },
          ],
          totals: { net: "90.00", tax: "17.10", gross: "107.10" },
        },
      });
      expect(JSON.stringify(first)).not.toContain("Interne Packanweisung");
      expect(first).not.toHaveProperty("pdf");

      const document = `/order-confirmations/${first.id}`;
      const pdf = await call("GET", document + "/pdf");
      expect(pdf.statusCode, pdf.body).toBe(200);
      expect(pdf.headers["content-type"]).toContain("application/pdf");
      expect(createHash("sha256").update(pdf.rawPayload).digest("hex")).toBe(
        first.sha256,
      );
      const text = pdf.rawPayload.toString("latin1");
      expect(text).toContain("%PDF-1.4");
      expect(text).toContain(`Auftragsbestätigung ${first.number}`);
      expect(text).toContain("Historischer Käufer");
      expect(text).toContain("1.5 hour x 60.00 EUR");
      expect(text).toContain("30 Tage Netto");
      expect(text).toContain("Ihr Zeichen: MB / 17");
      expect(text).toContain("Bestellnummer des Bestellers: PO-00219");
      expect(text).toContain("Gesamtbetrag 107.10 EUR");
      expect(text).not.toContain("Interne Packanweisung");

      await fixture.run(async (tx, s) => {
        await tx.financePaymentCondition.update({
          where: { id: termId },
          data: { name: "Neue Konditionen", dueDays: 4, version: 2 },
        });
        await tx.financeSaleOrder.update({
          where: { id: order.id },
          data: {
            destination: { kind: "pickup", country: "AT" },
            version: { increment: 1 },
          },
        });
        await tx.financeIssuerRelease.create({
          data: {
            id: randomUUID(),
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            snapshot: {
              legalName: "Neuer Aussteller",
              address: { street: "Neue Allee", country: "AT" },
            },
            profileVersion: 2,
            approvedBy: s.userId,
          },
        });
        expect(
          await tx.financeSaleOrder.count({ where: { id: order.id } }),
        ).toBe(1);
        expect(
          await tx.salesOrderConfirmation.count({
            where: { orderId: order.id },
          }),
        ).toBe(1);
        expect(
          await tx.financeDelivery.count({ where: { orderId: order.id } }),
        ).toBe(0);
        expect(
          await tx.financeStockMovement.count({ where: { reason: order.id } }),
        ).toBe(0);
        expect(
          (
            await tx.auditEvent.findMany({
              where: {
                resourceId: first.id,
                action: "sales.order_confirmation.issued",
              },
              select: { resourceId: true },
            })
          ).length,
        ).toBe(1);
      });

      expect(await okay(call("POST", history, { payload }))).toEqual(first);
      expect(await okay(call("GET", document))).toEqual(first);
      expect((await call("GET", document + "/pdf")).rawPayload).toEqual(
        pdf.rawPayload,
      );
      expect(
        await okay(
          call(
            "GET",
            history + "?q=AB-&pageSize=1&sort=issuedAt&direction=asc",
          ),
        ),
      ).toEqual({
        items: [
          {
            id: first.id,
            orderId: order.id,
            number: first.number,
            orderRevision: 1,
            issuedAt: first.issuedAt,
          },
        ],
        page: 1,
        pageSize: 1,
        total: 1,
      });
      expect(await okay(call("GET", history + "?q=%25"))).toMatchObject({
        items: [],
        total: 0,
      });
      await fail(
        call("GET", document, { projectId: fixture.otherProjectId }),
        404,
        "NOT_FOUND",
      );
      await fail(
        call("GET", document + "/pdf", { projectId: fixture.otherProjectId }),
        404,
        "NOT_FOUND",
      );
      await fail(
        call("GET", history, { projectId: fixture.otherProjectId }),
        404,
        "NOT_FOUND",
      );
      await fail(call("GET", document, { actor: "viewer" }), 403, "FORBIDDEN");
      await fail(
        call("GET", document, { actor: "outsider" }),
        404,
        "NOT_FOUND",
      );
      await fail(
        call("POST", history, {
          payload: { ...payload, issuerReleaseId: randomUUID() },
        }),
        409,
        "RETRY_CONFLICT",
      );
      await fail(
        call("POST", history, { payload: { ...payload, expectedRevision: 2 } }),
        409,
        "ORDER_VERSION_CONFLICT",
      );
      await expect(
        fixture.run((tx) =>
          tx.salesOrderConfirmation.update({
            where: { id: first.id },
            data: { number: "TAMPER" },
          }),
        ),
      ).rejects.toThrow("permission denied for table SalesOrderConfirmation");
    });

    it("pins confirmation and delivery sources across an approved commercial revision", async () => {
      const { order, issuerReleaseId, lineId, termId, shippingMethodId } = await seed(undefined, true);
      const options = await okay(call("GET", "/shipping-method-options"));
      expect(options).toMatchObject({
        items: expect.arrayContaining([{ id: shippingMethodId, name: "Synthetic pickup" }]),
      });
      const path = `/orders/${order.id}`;
      const confirmationPath = path + "/confirmations";
      const issued = (expectedRevision: number) =>
        okay<SalesOrderConfirmation>(
          call("POST", confirmationPath, {
            payload: { expectedRevision, issuerReleaseId, confirmed: true },
          }),
        );
      const original = await issued(1);
      const oldPdfPath = `/order-confirmations/${original.id}/pdf`;
      const oldPdf = await call("GET", oldPdfPath);
      expect(oldPdf.statusCode).toBe(200);
      const operationalLineId = order.lines[0]!.id;
      const deliver = () =>
        okay<{ id: string; orderRevision: number }>(
          call("POST", path + "/deliver", {
            payload: {
              externalKey: randomUUID(),
              deliveredOn: "2026-12-02",
              lines: [{ lineId: operationalLineId, quantity: "0.5" }],
            },
          }),
        );
      const firstDelivery = await deliver();
      expect(firstDelivery.orderRevision).toBe(1);

      const revisedTermId = await fixture.run(async (tx, s) => {
        const id = randomUUID();
        const term = await tx.financePaymentCondition.create({
          data: {
            id,
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            kind: "term",
            code: `AB-${id.slice(0, 7).toUpperCase()}`,
            name: "10 Tage Netto",
            dueDays: 10,
          },
        });
        return term.id;
      });
      const { version } = await okay<{ version: number }>(call("GET", path));
      const change: SalesOrderRevisionInput = {
        kind: "amendment",
        expectedVersion: version,
        reason: "Vereinbarte Restmenge und Konditionen",
        lines: [{ lineId: operationalLineId, openQuantity: "0.75" }],
        paymentTermId: revisedTermId,
        deliveryTerms: "Nach Vereinbarung",
      };
      expect(await approveRevision(path, change)).toMatchObject({ revision: 2 });

      const current = await issued(2);
      expect(current.id).not.toBe(original.id);
      expect(current.snapshot).toMatchObject({
        orderRevision: 2,
        deliveryTerms: "Nach Vereinbarung",
        paymentConditions: { term: { id: revisedTermId, dueDays: 10 } },
        lines: [
          {
            lineId: operationalLineId,
            sourceLineId: lineId,
            quantity: "1.25",
            unitNet: "60.00",
          },
        ],
        totals: { net: "75.00", tax: "14.25", gross: "89.25" },
      });
      expect(await issued(1)).toEqual(original);
      expect((await call("GET", oldPdfPath)).rawPayload).toEqual(oldPdf.rawPayload);

      const secondDelivery = await deliver();
      expect(secondDelivery.orderRevision).toBe(2);
      const secondPdfPath = `/order-confirmations/${current.id}/pdf`;
      const secondPdf = await call("GET", secondPdfPath);
      expect(secondPdf.statusCode).toBe(200);
      const afterSecondDeliveryVersion = await okay<{ version: number }>(
        call("GET", path),
      );
      expect(await approveRevision(path, {
        kind: "amendment",
        expectedVersion: afterSecondDeliveryVersion.version,
        reason: "Neue Konditionen für die noch offene Menge",
        lines: [],
        paymentTermId: termId,
        deliveryTerms: "Absprache mit dem Empfänger",
      })).toMatchObject({ revision: 3 });
      expect(await issued(2)).toEqual(current);
      expect((await call("GET", secondPdfPath)).rawPayload).toEqual(
        secondPdf.rawPayload,
      );

      const invoice = (deliveryId: string) =>
        okay<{ snapshot: unknown }>(
          call("POST", `/deliveries/${deliveryId}/issue`, {
            payload: { issueDate: "2026-12-02", issuerReleaseId, confirmed: true },
          }),
        );
      expect((await invoice(firstDelivery.id)).snapshot).toMatchObject({
        orderId: order.id,
        orderRevision: 1,
        paymentConditions: { term: { id: termId, dueDays: 30 } },
        total: "35.70",
      });
      expect((await invoice(secondDelivery.id)).snapshot).toMatchObject({
        orderId: order.id,
        orderRevision: 2,
        paymentConditions: { term: { id: revisedTermId, dueDays: 10 } },
        total: "35.70",
      });
      const originalDeliveryRecord = await okay(
        call("GET", `/records/delivery/${firstDelivery.id}`),
      );
      const laterDeliveryRecord = await okay(
        call("GET", `/records/delivery/${secondDelivery.id}`),
      );
      expect(originalDeliveryRecord).toMatchObject({
        deliveryDetails: {
          deliveryTerms: "Frei Empfänger",
          shippingMethod: { id: shippingMethodId, name: "Synthetic pickup" },
        },
      });
      expect(laterDeliveryRecord).toMatchObject({
        deliveryDetails: {
          deliveryTerms: "Nach Vereinbarung",
          shippingMethod: { id: shippingMethodId, name: "Synthetic pickup" },
        },
      });
      await fixture.run(async (tx, s) => {
        expect((await readOrderSource(tx, s, order.id)).orderRevision).toBe(3);
        expect((await readOrderSource(tx, s, order.id, null)).orderRevision).toBe(1);
        await expect(readOrderSource(tx, s, order.id, 4)).rejects.toMatchObject({
          code: "ORDER_REVISION_NOT_FOUND",
        });
      });
    });

    it("keeps the previous confirmation when a cancellation leaves no effective positions", async () => {
      const { order, issuerReleaseId } = await seed();
      const path = `/orders/${order.id}`;
      const confirmationPath = path + "/confirmations";
      const issuance = { expectedRevision: 1, issuerReleaseId, confirmed: true };
      const previous = await okay<SalesOrderConfirmation>(
        call("POST", confirmationPath, { payload: issuance }),
      );
      const change: SalesOrderRevisionInput = {
        kind: "cancellation",
        expectedVersion: order.version,
        reason: "Auftrag vollständig zurückgenommen",
        lines: [{ lineId: order.lines[0]!.id, quantity: "1.5" }],
      };
      expect(await approveRevision(path, change)).toMatchObject({ revision: 2 });
      await fail(
        call("POST", confirmationPath, {
          payload: { ...issuance, expectedRevision: 2 },
        }),
        409,
        "ORDER_CONFIRMATION_NO_EFFECTIVE_LINES",
      );
      expect(await okay(call("POST", confirmationPath, { payload: issuance }))).toEqual(
        previous,
      );
      expect(await okay(call("GET", confirmationPath))).toMatchObject({
        items: [{ id: previous.id, orderRevision: 1 }],
        total: 1,
      });
    });

    it("leaves issuance retryable when printable confirmation data or a valid issuer is missing", async () => {
      const { order, issuerReleaseId } = await seed("Historischer Käufer 雪");
      const history = `/orders/${order.id}/confirmations`;
      const payload = { expectedRevision: 1, issuerReleaseId, confirmed: true };
      const incompleteIssuerId = randomUUID();
      await fixture.run((tx, s) =>
        tx.financeIssuerRelease.create({
          data: {
            id: incompleteIssuerId,
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            profileVersion: 1,
            snapshot: { legalName: "Unvollständige Freigabe", address: {} },
            approvedBy: s.userId,
          },
        }),
      );
      await fail(
        call("POST", history, {
          payload: { ...payload, issuerReleaseId: incompleteIssuerId },
        }),
        409,
        "ISSUER_INCOMPLETE",
      );
      await fail(
        call("POST", history, {
          payload: { ...payload, issuerReleaseId: randomUUID() },
        }),
        404,
        "NOT_FOUND",
      );
      await fail(
        call("POST", history, { payload }),
        422,
        "ORDER_CONFIRMATION_PDF_CHARACTER_UNSUPPORTED",
      );
      const issuers = await okay<{ items: { id: string }[] }>(
        call("GET", "/confirmation-issuers"),
      );
      expect(issuers.items).toContainEqual(
        expect.objectContaining({ id: issuerReleaseId }),
      );
      expect(await okay(call("GET", history))).toMatchObject({
        items: [],
        total: 0,
      });
      await fixture.run(async (tx) => {
        expect(
          await tx.salesOrderConfirmation.count({
            where: { orderId: order.id },
          }),
        ).toBe(0);
        expect(
          await tx.financeSaleOrder.count({ where: { id: order.id } }),
        ).toBe(1);
      });
    });
  },
);
