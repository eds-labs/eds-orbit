import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  salesInvoiceDraftContextView,
  salesInvoiceDraftPreviewView,
  salesInvoiceDraftView,
  type SalesInvoiceDraftProposal,
} from "../../../packages/schemas/src/sales-invoice-draft.ts";
import { salesInvoiceListView } from "../../../packages/schemas/src/sales-invoice-list.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import {
  bookConsolidatedDelivery,
  previewConsolidatedDelivery,
} from "../src/modules/sales/consolidated-delivery.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
  deliver,
  issueDelivery,
  releaseIssuer,
  reserve,
} from "../src/modules/sales/service.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { orderBatchView } from "../../../packages/schemas/src/sales-order-batch.ts";
import { savePrintRoute, inspectPrintJob } from "../src/modules/erp-workflows/output/print.ts";
import { salesOrderBatchJob } from "../src/modules/sales/order-batches.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

type Actor = "owner" | "viewer" | "outsider";
const today = new Date().toISOString().slice(0, 10);
const draftPath = "/invoice-drafts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.18 versioned partial invoice drafts",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    let issuerId: string;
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
      })) {
        vi.stubEnv(key, value);
      }
      app = await buildServer();
      fixture = await shippingFixture();
      for (const [index, actor] of (
        ["owner", "viewer", "outsider"] as const
      ).entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${190 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode, response.body).toBe(200);
        const headers = response.headers["set-cookie"];
        cookies.set(
          actor,
          (Array.isArray(headers) ? headers : [headers])
            .map((value) => value!.split(";")[0])
            .join("; "),
        );
      }
      issuerId = await fixture.run(async (tx, s) => {
        await saveCompanyData(tx, s, {
          version: 0,
          profile: {
            ...emptyCompanyProfile,
            legalName: "Synthetic invoice draft issuer",
            address: {
              ...emptyCompanyProfile.address,
              street: "1 Synthetic Street",
              city: "Test City",
              country: "DE",
            },
          },
        });
        const issuer = await releaseIssuer(tx, s, {
          profileVersion: 1,
          confirmed: true,
          fields: ["legalName", "address"],
        });
        return issuer.id;
      });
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
      method: "GET" | "POST" | "PATCH",
      path: string,
      payload?: object,
      actor: Actor = "owner",
      projectId = fixture.projectId,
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

    async function okay(response: ReturnType<typeof request>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      expect(result.headers["cache-control"]).toBe("private, no-store");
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

    async function stock(quantity: number) {
      return fixture.run(async (tx, s) => {
        const item = await createStockItem(tx, s, {
          sku: randomUUID(),
          variant: "Synthetic Invoice Draft Item",
          unit: "piece",
          location: "AP08.18",
        });
        await moveStock(tx, s, item.id, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: quantity,
          reason: "Synthetic AP08.18 receipt",
        });
        return item.id;
      });
    }

    async function order(itemId: string, quantity: number) {
      const template = fixture.offerInput;
      return fixture.run(async (tx, s) => {
        const offer = await createOffer(tx, s, {
          ...template,
          externalKey: randomUUID(),
          snapshot: {
            ...template.snapshot,
            recipient: {
              ...template.snapshot.recipient,
              address: "1 Test Street\n00000 Test City",
            },
            destination: { kind: "delivery", country: "DE" },
            lines: [{ ...template.snapshot.lines[0]!, itemId, quantity }],
          },
        });
        await acceptOffer(tx, s, offer.id);
        return createOrder(tx, s, offer.id);
      });
    }

    async function delivered(quantity = 6) {
      const itemId = await stock(quantity);
      const sale = await order(itemId, quantity);
      const lineId = sale.lines[0]!.id;
      const selection = [{ lineId, quantity }];
      const delivery = await fixture.run(async (tx, s) => {
        await reserve(tx, s, sale.id, {
          externalKey: randomUUID(),
          lines: selection,
        });
        return deliver(tx, s, sale.id, {
          externalKey: randomUUID(),
          deliveredOn: today,
          lines: selection,
        });
      });
      return { itemId, sale, delivery, lineId };
    }

    const contextPath = (id: string) =>
      `/deliveries/${id}/invoice-draft-context`;
    const previewPath = (id: string) =>
      `/deliveries/${id}/invoice-draft-preview`;
    const proposal = (
      lineId: string,
      quantity: number | string,
    ): SalesInvoiceDraftProposal => ({
      currency: "EUR",
      lines: [{ lineId, quantity }],
    });

    async function context(deliveryId: string) {
      return salesInvoiceDraftContextView.parse(
        await okay(request("GET", contextPath(deliveryId))),
      );
    }

    async function create(
      deliveryId: string,
      input: SalesInvoiceDraftProposal,
      requestId = randomUUID(),
    ) {
      return salesInvoiceDraftView.parse(
        await okay(
          request("POST", draftPath, { deliveryId, requestId, ...input }),
        ),
      );
    }

    function effects() {
      return fixture.run(async (tx) => ({
        invoices: await tx.financeIssuedInvoice.count(),
        allocations: await tx.salesInvoiceAllocation.count(),
        receivables: await tx.financeInvoice.count(),
        stockMoves: await tx.financeStockMovement.count(),
      }));
    }

    it("previews, replays, edits and discards a partial selection without consuming billing quantity", async () => {
      const { delivery, lineId, sale } = await delivered();
      const before = await effects();
      const initial = await context(delivery.id);
      expect(initial).toMatchObject({
        sourceStatus: "ready",
        lines: [
          {
            lineId,
            orderId: sale.id,
            orderRevision: delivery.orderRevision,
            unitCode: "piece",
            unitNet: "20.00",
            taxBasisPoints: 1900,
            delivered: 6,
            invoiced: 0,
            available: 6,
          },
        ],
      });
      const preview = salesInvoiceDraftPreviewView.parse(
        await okay(
          request("POST", previewPath(delivery.id), proposal(lineId, 4)),
        ),
      );
      expect(preview).toMatchObject({
        context: initial,
        lines: [
          {
            lineId,
            quantity: 4,
            remaining: 2,
            amount: "80.00",
            tax: "15.20",
            unitSnapshot: { baseQuantity: 4 },
          },
        ],
        totals: { net: "80.00", tax: "15.20", gross: "95.20" },
      });
      expect(await fixture.run((tx) => tx.salesInvoiceDraft.count())).toBe(0);
      const requestId = randomUUID();
      const [draft, replay] = await Promise.all([
        create(delivery.id, proposal(lineId, 4), requestId),
        create(delivery.id, proposal(lineId, "4.000"), requestId),
      ]);
      expect(replay).toEqual(draft);
      expect(draft).toMatchObject({
        version: 1,
        status: "draft",
        lines: [{ quantity: 4 }],
      });
      expect(draft).not.toHaveProperty("number");
      expect(await context(delivery.id)).toEqual(initial);
      await denied(
        request("POST", draftPath, {
          requestId,
          deliveryId: delivery.id,
          ...proposal(lineId, 3),
        }),
        409,
        "RETRY_CONFLICT",
      );

      const competing = await create(delivery.id, proposal(lineId, 6));
      expect(competing.id).not.toBe(draft.id);
      const listed = salesInvoiceListView.parse(
        await okay(request("GET", "/invoices")),
      );
      expect(listed.items).toHaveLength(2);
      expect(listed.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: competing.id,
            documentStatus: "draft",
          }),
          expect.objectContaining({ id: draft.id, documentStatus: "draft" }),
        ]),
      );
      const path = `${draftPath}/${draft.id}`;
      expect(
        salesInvoiceDraftView.parse(await okay(request("GET", path))),
      ).toEqual(draft);
      const changed = salesInvoiceDraftView.parse(
        await okay(
          request("PATCH", path, {
            expectedVersion: 1,
            ...proposal(lineId, 2),
          }),
        ),
      );
      expect(changed).toMatchObject({
        id: draft.id,
        version: 2,
        lines: [{ quantity: 2, amount: "40.00", tax: "7.60" }],
      });
      await denied(
        request("PATCH", path, { expectedVersion: 1, ...proposal(lineId, 1) }),
        409,
        "SALES_INVOICE_DRAFT_CONFLICT",
      );
      const discarded = salesInvoiceDraftView.parse(
        await okay(request("POST", `${path}/discard`, { expectedVersion: 2 })),
      );
      expect(discarded).toMatchObject({
        id: draft.id,
        status: "discarded",
        version: 3,
      });
      await denied(
        request("PATCH", path, { expectedVersion: 3, ...proposal(lineId, 1) }),
        409,
        "SALES_INVOICE_DRAFT_DISCARDED",
      );
      expect(
        salesInvoiceListView
          .parse(await okay(request("GET", "/invoices")))
          .items.map(({ id }) => id),
      ).toEqual([competing.id]);
      expect(await context(delivery.id)).toEqual(initial);
      expect(await effects()).toEqual(before);
    });

    it("balances only actual issued quantities and revalidates a saved selection", async () => {
      const { delivery, lineId, sale } = await delivered();
      const draft = await create(delivery.id, proposal(lineId, 5));
      await fixture.run(async (tx, s) => {
        const invoice = await tx.financeIssuedInvoice.create({
          data: {
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            id: randomUUID(),
            issuerReleaseId: issuerId,
            number: `AP08-18-ISSUED-${randomUUID()}`,
            deliveryId: null,
            snapshot: {
              currency: "EUR",
              lines: [
                {
                  positionId: lineId,
                  quantity: 2,
                  amount: "40.00",
                  tax: "7.60",
                  unitCode: "piece",
                  orderRevision: delivery.orderRevision,
                },
              ],
            },
            pdf: Buffer.from("Synthetic partial invoice"),
            sha256: createHash("sha256")
              .update("Synthetic partial invoice")
              .digest("hex"),
          },
        });
        await tx.salesInvoiceAllocation.create({
          data: {
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            invoiceId: invoice.id,
            invoiceLineId: lineId,
            orderId: sale.id,
            orderLineId: lineId,
            deliveryId: delivery.id,
            orderRevision: delivery.orderRevision,
            quantity: 2,
            unitCode: "piece",
            amount: "40.00",
            tax: "7.60",
          },
        });
      });
      expect(await context(delivery.id)).toMatchObject({
        lines: [{ lineId, delivered: 6, invoiced: 2, available: 4 }],
      });
      const path = `${draftPath}/${draft.id}`;
      expect(
        salesInvoiceDraftView.parse(await okay(request("GET", path))),
      ).toEqual(draft);
      await denied(
        request("PATCH", path, { expectedVersion: 1, ...proposal(lineId, 5) }),
        409,
        "SALES_INVOICE_DRAFT_QUANTITY_UNAVAILABLE",
      );
      const changed = salesInvoiceDraftView.parse(
        await okay(
          request("PATCH", path, {
            expectedVersion: 1,
            ...proposal(lineId, 4),
          }),
        ),
      );
      expect(changed).toMatchObject({ version: 2, lines: [{ quantity: 4 }] });
      await denied(
        request("POST", `/deliveries/${delivery.id}/issue`, {
          issuerReleaseId: issuerId,
          issueDate: today,
          dueDate: today,
          confirmed: true,
        }),
        409,
        "DELIVERY_INVOICE_ALLOCATION_CONFLICT",
      );
    });

    it("rejects foreign identities, excessive or unsupported quantities, currency mismatches and missing rights", async () => {
      const { delivery, lineId } = await delivered();
      const before = await effects();
      const path = previewPath(delivery.id);
      await denied(
        request("POST", path, proposal(lineId, 7)),
        409,
        "SALES_INVOICE_DRAFT_QUANTITY_UNAVAILABLE",
      );
      await denied(
        request("POST", path, proposal(lineId, "0.5")),
        422,
        "NONREPRESENTABLE_INTEGER_BASE_QUANTITY",
      );
      await denied(
        request("POST", path, { ...proposal(lineId, 4), currency: "USD" }),
        409,
        "SALES_INVOICE_DRAFT_CURRENCY_MISMATCH",
      );
      await denied(
        request("POST", path, proposal(randomUUID(), 1)),
        409,
        "SALES_INVOICE_DRAFT_SOURCE_UNAVAILABLE",
      );
      await denied(
        request(
          "POST",
          draftPath,
          {
            deliveryId: delivery.id,
            requestId: randomUUID(),
            ...proposal(lineId, 4),
          },
          "viewer",
        ),
        403,
        "FORBIDDEN",
      );
      await denied(
        request("GET", contextPath(delivery.id), undefined, "outsider"),
        404,
        "NOT_FOUND",
      );
      await denied(
        request(
          "GET",
          contextPath(delivery.id),
          undefined,
          "owner",
          fixture.otherProjectId,
        ),
        404,
        "NOT_FOUND",
      );
      expect(
        await fixture.run((tx) =>
          tx.salesInvoiceDraft.count({ where: { deliveryId: delivery.id } }),
        ),
      ).toBe(0);
      expect(await effects()).toEqual(before);
    });

    it("returns no balance on a complete issuance and on unverifiable historical provenance", async () => {
      const verified = await delivered();
      await fixture.run((tx, s) =>
        issueDelivery(tx, s, verified.delivery.id, {
          issuerReleaseId: issuerId,
          issueDate: today,
          dueDate: today,
          confirmed: true,
        }),
      );
      expect(await context(verified.delivery.id)).toMatchObject({
        sourceStatus: "ready",
        lines: [{ delivered: 6, invoiced: 6, available: 0 }],
      });
      await denied(
        request(
          "POST",
          previewPath(verified.delivery.id),
          proposal(verified.lineId, 1),
        ),
        409,
        "SALES_INVOICE_DRAFT_QUANTITY_UNAVAILABLE",
      );

      const uncertain = await delivered();
      await fixture.run((tx, s) =>
        tx.financeIssuedInvoice.create({
          data: {
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            id: randomUUID(),
            number: `AP08-18-HISTORICAL-${randomUUID()}`,
            issuerReleaseId: issuerId,
            deliveryId: uncertain.delivery.id,
            snapshot: { currency: "EUR", lines: [] },
            pdf: Buffer.from("Synthetic historical invoice"),
            sha256: createHash("sha256")
              .update("Synthetic historical invoice")
              .digest("hex"),
          },
        }),
      );
      expect(await context(uncertain.delivery.id)).toMatchObject({
        sourceStatus: "historical_source_uncertain",
        lines: [{ delivered: 6, invoiced: null, available: 0 }],
      });
      await denied(
        request(
          "POST",
          previewPath(uncertain.delivery.id),
          proposal(uncertain.lineId, 1),
        ),
        409,
        "SALES_INVOICE_DRAFT_SOURCE_UNVERIFIED",
      );
    });

    it("keeps the original order and revision for each line of a combined delivery", async () => {
      const itemId = await stock(6);
      const first = await order(itemId, 3);
      const second = await order(itemId, 3);
      const orders = [first, second];
      const input = {
        deliveredOn: today,
        sources: orders.map((sale) => ({
          orderId: sale.id,
          lines: [{ lineId: sale.lines[0]!.id, quantity: 3 }],
        })),
      };
      const delivery = await fixture.run(async (tx, s) => {
        const preview = await previewConsolidatedDelivery(tx, s, input);
        return bookConsolidatedDelivery(tx, s, {
          ...input,
          approvalHash: preview.approvalHash,
          externalKey: randomUUID(),
          confirmed: true,
        });
      });
      const initial = await context(delivery.id);
      expect(initial.lines).toEqual(
        expect.arrayContaining(
          orders.map((sale) =>
            expect.objectContaining({
              orderId: sale.id,
              orderReference: sale.externalKey,
              lineId: sale.lines[0]!.id,
              orderRevision: sale.orderRevision,
              delivered: 3,
              invoiced: 0,
              available: 3,
            }),
          ),
        ),
      );
      const draft = await create(delivery.id, {
        currency: "EUR",
        lines: orders.map((sale) => ({
          lineId: sale.lines[0]!.id,
          quantity: 2,
        })),
      });
      expect(draft.lines).toEqual(
        expect.arrayContaining(
          orders.map((sale) =>
            expect.objectContaining({
              orderId: sale.id,
              orderReference: sale.externalKey,
              quantity: 2,
            }),
          ),
        ),
      );
      expect(draft.totals).toEqual({
        net: "80.00",
        tax: "15.20",
        gross: "95.20",
      });
    });
    it("queues native invoice drafts and print output without duplicating either", async () => {
      vi.stubEnv("ORBIT_ERP_WORKFLOWS", "true");
      vi.stubEnv("ORBIT_ERP_DOCUMENT_OUTPUT", "true");
      const { sale, delivery } = await delivered();
      const path = "/order-batches";
      async function runBatch(input: object) {
        const batch = orderBatchView.parse(await okay(request("POST", path, { id: randomUUID(), orderIds: [sale.id], ...input })));
        expect(batch.entries).toMatchObject([{ state: "ready", sourceId: delivery.id }]);
        await okay(request("POST", `${path}/${batch.id}/confirm`, { revision: batch.revision, confirmed: true }));
        const job = await fixture.run((tx, s) => tx.entity.findFirstOrThrow({
          where: { workspaceId: s.workspaceId, projectId: s.projectId, kind: "jobs",
            AND: [{ data: { path: ["topic"], equals: "sales-order-batch" } }, { data: { path: ["resourceId"], equals: batch.id } }] },
        }));
        const context = { scope: { ...fixture.scope(), role: "owner" as const, userId: "worker" },
          jobId: job.id, job: job.data as Record<string, unknown>, executionMode: "test" as const };
        await salesOrderBatchJob.handler(context);
        await salesOrderBatchJob.handler(context);
        const result = orderBatchView.parse(await okay(request("GET", `${path}/${batch.id}`))).entries[0]!;
        expect(result).toMatchObject({ state: "succeeded", resultId: expect.any(String) });
        return result.resultId!;
      }
      const invoiceId = await runBatch({ action: "invoice_draft" });
      expect(await fixture.run((tx) => tx.salesInvoiceDraft.findFirst({ where: { id: invoiceId }, select: { status: true, deliveryId: true } })))
        .toEqual({ status: "draft", deliveryId: delivery.id });
      expect(orderBatchView.parse(await okay(request("POST", path, {
        id: randomUUID(), orderIds: [sale.id], action: "invoice_draft",
      }))).entries).toMatchObject([{ state: "skipped", code: "SALES_ORDER_BATCH_INVOICE_EXISTS" }]);
      const location = { site: "Synthetic dispatch", workplace: "Bench 1" };
      await fixture.run((tx, s) => savePrintRoute(tx, s, {
        ...location, document: "delivery", printer: "Synthetic printer",
        format: "pdf", paper: "a4", copies: 1, template: "native", available: true,
      }));
      const output = { action: "print", kind: "delivery", location };
      const printId = await runBatch(output);
      expect(await runBatch(output)).toBe(printId);
      expect(await fixture.run((tx, s) => inspectPrintJob(tx, s, printId))).toMatchObject({
        sourceId: delivery.id, state: "queued", routing: { printer: "Synthetic printer" },
      });
    });

  },
);
