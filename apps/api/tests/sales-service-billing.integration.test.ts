import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import {
  salesInvoiceDraftContextView,
  salesInvoiceDraftPreviewView,
  salesInvoiceDraftView,
} from "../../../packages/schemas/src/sales-invoice-draft.ts";
import {
  salesInvoiceIssuePreview,
  salesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue.ts";
import { salesInvoiceListView } from "../../../packages/schemas/src/sales-invoice-list.ts";
import {
  salesServiceProofsView,
  salesServiceProofView,
  type SalesServiceProof,
} from "../../../packages/schemas/src/sales-service-proof.ts";
import { paymentCalendarDeadline } from "../src/modules/finance/contract.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
  deliver,
  releaseIssuer,
  reserve,
} from "../src/modules/sales/service.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

type Actor = "owner" | "viewer";
const date = new Date();
const today = date.toISOString().slice(0, 10);
date.setUTCDate(date.getUTCDate() - 1);
const yesterday = date.toISOString().slice(0, 10);
const draftPath = (draftId: string) => `/invoice-drafts/${draftId}`;

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.21 performed service billing through Sales invoices",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    let issuerReleaseId: string;
    const cookies = new Map<Actor, string>();

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_SALES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      })) {
        vi.stubEnv(key, value);
      }
      app = await buildServer();
      fixture = await shippingFixture();
      issuerReleaseId = await fixture.run(async (tx, s) => {
        await saveCompanyData(tx, s, {
          version: 0,
          profile: {
            ...emptyCompanyProfile,
            legalName: "Synthetic proof issuer",
            address: {
              ...emptyCompanyProfile.address,
              street: "1 Synthetic Street",
              city: "Test City",
              country: "DE",
            },
          },
        });
        return (
          await releaseIssuer(tx, s, {
            profileVersion: 1,
            confirmed: true,
            fields: ["legalName", "address"],
          })
        ).id;
      });
      for (const [index, actor] of (["owner", "viewer"] as const).entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${230 + index}`,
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

    async function okay(response: ReturnType<typeof call>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }

    async function denied(
      response: ReturnType<typeof call>,
      status: number,
      code: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      expect(result.json()).toMatchObject({ error: { code } });
    }

    async function order(
      serviceQuantity: number | string,
      mixed = false,
      unit = "hour",
    ) {
      return fixture.run(async (tx, s) => {
        const template = fixture.offerInput;
        const service = {
          quantity: serviceQuantity,
          unit,
          unitNet: "60.00",
          taxBasisPoints: 1900,
          categoryId: null,
          description:
            unit === "hour"
              ? "Synthetic service consultation"
              : "Synthetic nonstock good",
        };
        const lines: object[] = [service];
        if (mixed) {
          const item = await createStockItem(tx, s, {
            sku: randomUUID(),
            variant: "Synthetic mixed-order good",
            location: "AP08.21",
            unit: "piece",
          });
          await moveStock(tx, s, item.id, {
            externalKey: randomUUID(),
            kind: "receipt",
            delta: 2,
            reason: "Synthetic mixed-order receipt",
          });
          lines.push({
            ...template.snapshot.lines[0]!,
            itemId: item.id,
            quantity: 2,
          });
        }
        const offer = await createOffer(tx, s, {
          ...template,
          externalKey: randomUUID(),
          snapshot: {
            ...template.snapshot,
            destination: {
              kind: mixed || unit !== "hour" ? "delivery" : "service",
              country: "DE",
            },
            lines,
          },
        });
        await acceptOffer(tx, s, offer.id);
        return createOrder(tx, s, offer.id);
      });
    }

    const orderProofsPath = (orderId: string) =>
      `/orders/${orderId}/service-proofs`;
    const proofPath = (proofId: string) => `/service-proofs/${proofId}`;
    function captureInput(lineId: string, quantity: number | string) {
      return { lineId, quantity, performedOn: today, requestId: randomUUID() };
    }
    function proposal(proof: SalesServiceProof, quantity = proof.quantity) {
      return {
        currency: "EUR",
        lines: [{ lineId: proof.orderLineId, quantity }],
      };
    }

    async function capture(
      orderId: string,
      lineId: string,
      quantity: number | string,
    ) {
      return salesServiceProofView.parse(
        await okay(
          call(
            "POST",
            orderProofsPath(orderId),
            captureInput(lineId, quantity),
          ),
        ),
      );
    }

    async function context(proofId: string) {
      return salesInvoiceDraftContextView.parse(
        await okay(call("GET", proofPath(proofId) + "/invoice-draft-context")),
      );
    }

    async function createDraft(proof: SalesServiceProof) {
      return salesInvoiceDraftView.parse(
        await okay(
          call("POST", "/invoice-drafts", {
            serviceProofId: proof.id,
            requestId: randomUUID(),
            ...proposal(proof),
          }),
        ),
      );
    }

    const dates = () => ({
      issueDate: today,
      dueDate: paymentCalendarDeadline(today, 30),
    });

    async function approval(draft: { id: string; version: number }) {
      const input = {
        issuerReleaseId,
        expectedVersion: draft.version,
        ...dates(),
      };
      const preview = salesInvoiceIssuePreview.parse(
        await okay(call("POST", draftPath(draft.id) + "/issue-preview", input)),
      );
      return {
        preview,
        booking: {
          ...input,
          approvalHash: preview.approvalHash,
          confirmed: true,
          requestId: randomUUID(),
        },
      };
    }

    async function effects() {
      return fixture.run(async (tx) => ({
        proofs: await tx.salesServiceProof.count(),
        stockMoves: await tx.financeStockMovement.count(),
        deliveries: await tx.financeDelivery.count(),
        invoices: await tx.financeIssuedInvoice.count(),
        allocations: await tx.salesInvoiceAllocation.count(),
        handoffs: await tx.financeDocumentHandoff.count(),
      }));
    }

    it("rejects a stale direct quantity edit after a partial service proof", async () => {
      const sold = await order(3);
      const lineId = sold.lines[0]!.id;
      const path = `/orders/${sold.id}`;
      const input = captureInput(lineId, 1);
      const proof = await okay(call("POST", orderProofsPath(sold.id), input));
      await denied(call("POST", path + "/revisions/save", {
        expectedVersion: sold.version, externalKey: randomUUID(),
        lines: [{ lineId, openQuantity: "2.5" }],
      }), 409, "ORDER_VERSION_CONFLICT");
      expect(await okay(call("POST", orderProofsPath(sold.id), input))).toEqual(proof);
      expect(await okay(call("GET", path))).toMatchObject({
        version: sold.version + 1,
        lines: [{ id: lineId, performed: 1, outstanding: 2 }],
      });
      expect(await okay(call("POST", path + "/revisions/preview", {
        kind: "amendment", expectedVersion: sold.version + 1,
        reason: "Synthetic increase of the unfulfilled service remainder",
        lines: [{ lineId, openQuantity: "2.5" }],
      }))).toMatchObject({
        lines: [{ lineId, after: { ordered: "3.5", open: "2.5" } }],
      });
    });

    it("captures and bills 1.5 hours exactly with Inventory and Finance disabled, with competing and replayed issue", async () => {
      const baseline = await effects();
      vi.stubEnv("ORBIT_INVENTORY", "false");
      vi.stubEnv("ORBIT_FINANCE", "false");
      try {
        const sold = await order(3);
        const lineId = sold.lines[0]!.id;
        const path = orderProofsPath(sold.id);
        const fakeDelivery = {
          deliveredOn: today,
          destination: { kind: "service", country: "DE" },
          lines: [{ lineId, quantity: 1 }],
        };
        await denied(
          call(
            "POST",
            `/orders/${sold.id}/delivery-assistant/preview`,
            fakeDelivery,
          ),
          409,
          "SALES_SERVICE_PROOF_REQUIRED",
        );
        await denied(
          call("POST", `/orders/${sold.id}/deliver`, {
            ...fakeDelivery,
            externalKey: randomUUID(),
          }),
          409,
          "SALES_SERVICE_PROOF_REQUIRED",
        );
        const input = captureInput(lineId, "1.5");
        const captured = salesServiceProofView.parse(
          await okay(call("POST", path, input)),
        );
        expect(captured).toMatchObject({
          quantity: "1.5",
          unitCode: "hour",
          orderLineId: lineId,
          performedOn: today,
          availableToInvoice: "1.5",
          invoiced: 0,
        });
        expect(
          await okay(call("POST", path, { ...input, quantity: "1.50" })),
        ).toEqual(captured);
        await denied(
          call("POST", path, { ...input, quantity: 1 }),
          409,
          "RETRY_CONFLICT",
        );

        await denied(
          call("POST", path, captureInput(lineId, "1.500001")),
          409,
          "SALES_SERVICE_PROOF_QUANTITY_UNAVAILABLE",
        );
        await denied(
          call("POST", `/orders/${sold.id}/deliver`, {
            deliveredOn: today,
            externalKey: randomUUID(),
            lines: [{ lineId, quantity: 1 }],
          }),
          409,
          "SALES_SERVICE_PROOF_REQUIRED",
        );
        await okay(call("POST", `/orders/${sold.id}/cancel`, { lineId }));
        const proofList = salesServiceProofsView.parse(
          await okay(call("GET", path)),
        );
        expect(proofList.lines).toMatchObject([
          {
            lineId,
            performed: "1.5",
            canceled: "1.5",
            availableToPerform: 0,
          },
        ]);
        await denied(
          call("POST", path, captureInput(lineId, "0.5")),
          409,
          "SALES_SERVICE_PROOF_ORDER_UNAVAILABLE",
        );
        expect(await effects()).toEqual({
          ...baseline,
          proofs: baseline.proofs + 1,
        });

        const source = await context(captured.id);
        expect(source).toMatchObject({
          serviceProof: {
            id: captured.id,
            orderId: sold.id,
            performedOn: today,
          },
          lines: [
            {
              lineId,
              delivered: "1.5",
              invoiced: 0,
              available: "1.5",
              unitCode: "hour",
            },
          ],
        });
        expect(source).not.toHaveProperty("deliveryId");
        const preview = salesInvoiceDraftPreviewView.parse(
          await okay(
            call(
              "POST",
              proofPath(captured.id) + "/invoice-draft-preview",
              proposal(captured),
            ),
          ),
        );
        expect(preview.totals).toEqual({
          net: "90.00",
          tax: "17.10",
          gross: "107.10",
        });
        await denied(
          call(
            "POST",
            proofPath(captured.id) + "/invoice-draft-preview",
            proposal(captured, "1.500001"),
          ),
          409,
          "SALES_INVOICE_DRAFT_QUANTITY_UNAVAILABLE",
        );

        const [initial, right] = await Promise.all([
          createDraft(captured),
          createDraft(captured),
        ]);
        const leftPath = draftPath(initial.id);
        const firstEdit = salesInvoiceDraftView.parse(
          await okay(
            call("PATCH", leftPath, {
              expectedVersion: initial.version,
              ...proposal(captured, 1),
            }),
          ),
        );
        expect(firstEdit).toMatchObject({
          serviceProof: { id: captured.id },
          version: initial.version + 1,
          totals: { gross: "71.40" },
        });
        const left = salesInvoiceDraftView.parse(
          await okay(
            call("PATCH", leftPath, {
              expectedVersion: firstEdit.version,
              ...proposal(captured),
            }),
          ),
        );
        await denied(
          call("POST", leftPath + "/issue-preview", {
            issuerReleaseId,
            expectedVersion: left.version,
            ...dates(),
            issueDate: yesterday,
          }),
          422,
          "SALES_INVOICE_ISSUE_DATE_BEFORE_SERVICE",
        );
        const trials = await Promise.all([approval(left), approval(right)]);
        expect(trials[0]!.preview.serviceProof).toMatchObject({
          id: captured.id,
        });
        const responses = await Promise.all(
          [left, right].map(({ id }, index) =>
            call("POST", draftPath(id) + "/issue", trials[index]!.booking),
          ),
        );
        expect(
          responses.map(({ statusCode }) => statusCode).sort(),
          responses.map(({ body }) => body).join("\n"),
        ).toEqual([200, 409]);
        const winner = responses.findIndex(
          ({ statusCode }) => statusCode === 200,
        );
        expect(responses[1 - winner]!.json()).toMatchObject({
          error: { code: "SALES_INVOICE_ISSUE_SOURCE_CHANGED" },
        });
        const receipt = salesInvoiceIssueReceipt.parse(
          responses[winner]!.json(),
        );
        const winningPath = draftPath([left, right][winner]!.id) + "/issue";
        expect(
          await okay(call("POST", winningPath, trials[winner]!.booking)),
        ).toEqual(receipt);
        expect((await context(captured.id)).lines).toMatchObject([
          { invoiced: "1.5", available: 0 },
        ]);
        expect(await effects()).toEqual({
          ...baseline,
          proofs: baseline.proofs + 1,
          invoices: baseline.invoices + 1,
          allocations: baseline.allocations + 1,
        });

        const record = await okay(
          call("GET", `/records/invoice/${receipt.id}`),
        );
        expect(record).toMatchObject({
          invoiceSourceState: "verified",
          accountingStatus: "pending",
          total: "107.10",
          invoiceAllocations: [
            {
              orderId: sold.id,
              orderLineId: lineId,
              serviceProofId: captured.id,
              serviceProofReference: captured.reference,
              deliveryId: null,
              quantity: "1.5",
              unitCode: "hour",
              amount: "90.00",
              tax: "17.10",
            },
          ],
        });
        const register = salesInvoiceListView.parse(
          await okay(
            call(
              "GET",
              `/invoices?q=${encodeURIComponent(captured.reference)}&documentStatus=issued`,
            ),
          ),
        );
        expect(register.items).toMatchObject([
          {
            id: receipt.id,
            deliveryReferences: [],
            serviceProofReferences: [captured.reference],
          },
        ]);
        const pdf = await call("GET", `/invoices/${receipt.id}/pdf`);
        expect(pdf.statusCode, pdf.body).toBe(200);
        expect(pdf.rawPayload.toString("latin1")).toContain(
          "Service proof SVC-",
        );
        expect(pdf.rawPayload.toString("latin1")).toContain("1.5 hour");
        expect(createHash("sha256").update(pdf.rawPayload).digest("hex")).toBe(
          receipt.sha256,
        );

        vi.stubEnv("ORBIT_FINANCE", "true");
        const posting = { categories: { [lineId]: fixture.categoryId } };
        const postingPath = `/invoices/${receipt.id}/accounting`;
        const [posted, replayed] = await Promise.all([
          okay(call("POST", postingPath, posting)),
          okay(call("POST", postingPath, posting)),
        ]);
        expect(posted.accountingStatus).toBe("posted");
        expect(replayed.invoiceId).toBe(posted.invoiceId);
        await fixture.run(async (tx) => {
          const receivable = await tx.financeInvoice.findUniqueOrThrow({
            where: { id: posted.invoiceId },
          });
          expect(receivable.totalMicros).toBe(107_100_000n);
          const retained = await tx.financeIssuedInvoice.findUniqueOrThrow({
            where: { id: receipt.id },
          });
          expect(retained.deliveryId).toBeNull();
          expect(retained.snapshot).toMatchObject({
            serviceProof: { id: captured.id },
            total: "107.10",
          });
          expect(retained.snapshot).not.toHaveProperty("deliveryId");
          expect(
            await tx.financeDocumentHandoff.count({
              where: { sourceDocumentId: receipt.id },
            }),
          ).toBe(1);
        });
        expect(
          (await call("GET", `/invoices/${receipt.id}/pdf`)).rawPayload,
        ).toEqual(pdf.rawPayload);
      } finally {
        vi.stubEnv("ORBIT_INVENTORY", "true");
        vi.stubEnv("ORBIT_FINANCE", "true");
      }
    });

    it("retains delivery workflows for unstocked goods sold by the piece", async () => {
      const sold = await order(2, false, "piece");
      const lineId = sold.lines[0]!.id;
      const path = `/orders/${sold.id}`;
      const record = await okay(call("GET", `/records/order/${sold.id}`));
      expect(record.serviceOnly).toBeUndefined();
      expect(record.lines[0]?.serviceEligible).toBe(true);
      expect(record.lines[0]?.requiresServiceProof).toBeUndefined();
      const list = await okay(
        call("GET", "/orders?q=" + encodeURIComponent(sold.externalKey)),
      );
      expect(list.items[0]?.id).toBe(sold.id);
      expect(list.items[0]?.serviceOnly).toBeUndefined();
      const assistant = await okay(call("GET", path + "/delivery-assistant"));
      expect(assistant.lines[0]).toMatchObject({ lineId, recommended: 2 });
      expect(assistant.lines[0]?.requiresServiceProof).toBeUndefined();
      expect(
        await okay(
          call("POST", path + "/deliver", {
            externalKey: randomUUID(),
            deliveredOn: today,
            lines: [{ lineId, quantity: 1 }],
          }),
        ),
      ).toMatchObject({ orderId: sold.id, lines: [{ lineId, quantity: 1 }] });
    });

    it("keeps a mixed order's real goods delivery distinct, retaining its earlier PDF and proof scope", async () => {
      const sold = await order(2, true);
      const [service, goods] = sold.lines;
      const path = orderProofsPath(sold.id);
      const attempted = await call("POST", path, captureInput(goods!.id, 1));
      expect(attempted.statusCode, attempted.body).toBe(409);
      await denied(
        call("POST", path, captureInput(service!.id, 1), "viewer"),
        403,
        "FORBIDDEN",
      );

      const old = await fixture.run(async (tx, s) => {
        const lines = [{ lineId: goods!.id, quantity: 2 }];
        await reserve(tx, s, sold.id, { externalKey: randomUUID(), lines });
        return deliver(tx, s, sold.id, {
          externalKey: randomUUID(),
          lines,
          deliveredOn: yesterday,
        });
      });
      const legacyOutput = await okay(
        call("POST", `/deliveries/${old.id}/issue`, {
          issuerReleaseId,
          ...dates(),
          confirmed: true,
        }),
      );
      const legacyPdf = await call("GET", `/invoices/${legacyOutput.id}/pdf`);
      expect(legacyPdf.statusCode, legacyPdf.body).toBe(200);
      const before = await effects();
      const proof = await capture(sold.id, service!.id, "1.5");
      const foreign = fixture.otherProjectId;
      await denied(
        call(
          "GET",
          proofPath(proof.id) + "/invoice-draft-context",
          undefined,
          "owner",
          foreign,
        ),
        404,
        "NOT_FOUND",
      );
      await denied(
        call(
          "POST",
          "/invoice-drafts",
          {
            serviceProofId: proof.id,
            requestId: randomUUID(),
            ...proposal(proof),
          },
          "owner",
          foreign,
        ),
        404,
        "NOT_FOUND",
      );
      const draft = await createDraft(proof);
      const draftRegister = salesInvoiceListView.parse(
        await okay(
          call(
            "GET",
            `/invoices?q=${encodeURIComponent(proof.reference)}&documentStatus=draft`,
          ),
        ),
      );
      expect(draftRegister.items).toMatchObject([
        {
          id: draft.id,
          orderReferences: [sold.externalKey],
          deliveryReferences: [],
          serviceProofReferences: [proof.reference],
        },
      ]);
      const exactDrafts = salesInvoiceListView.parse(
        await okay(call("GET", `/invoices?orderId=${sold.id}&documentStatus=draft`)),
      );
      expect(exactDrafts.items).toEqual(draftRegister.items);
      const foreignDrafts = salesInvoiceListView.parse(
        await okay(call("GET", `/invoices?orderId=${sold.id}`, undefined, "owner", foreign)),
      );
      expect(foreignDrafts.items).toEqual([]);
      const { booking } = await approval(draft);
      const issued = salesInvoiceIssueReceipt.parse(
        await okay(call("POST", draftPath(draft.id) + "/issue", booking)),
      );
      expect(await effects()).toEqual({
        ...before,
        proofs: before.proofs + 1,
        invoices: before.invoices + 1,
        allocations: before.allocations + 1,
      });
      const orderDetail = await okay(call("GET", `/records/order/${sold.id}`));
      expect(orderDetail.lines).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: service!.id,
            performed: "1.5",
            delivered: 0,
          }),
          expect.objectContaining({
            id: goods!.id,
            delivered: 2,
            outstanding: 0,
          }),
        ]),
      );
      await fixture.run(async (tx) => {
        const rows = await tx.salesInvoiceAllocation.findMany({
          where: { invoiceId: { in: [legacyOutput.id, issued.id] } },
        });
        expect(rows).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              invoiceId: legacyOutput.id,
              serviceProofId: null,
              deliveryId: old.id,
              orderLineId: goods!.id,
            }),
            expect.objectContaining({
              invoiceId: issued.id,
              serviceProofId: proof.id,
              deliveryId: null,
              orderLineId: service!.id,
            }),
          ]),
        );
      });
      const after = await call("GET", `/invoices/${legacyOutput.id}/pdf`);
      expect(after.rawPayload).toEqual(legacyPdf.rawPayload);
      expect(createHash("sha256").update(after.rawPayload).digest("hex")).toBe(
        legacyOutput.sha256,
      );
    });
  },
);
