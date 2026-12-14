import { createHash, randomUUID } from "node:crypto";
import type * as PdfJs from "pdfjs-dist";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import {
  financeAdvanceReceiptView,
  salesOrderAdvanceView,
} from "../../../packages/schemas/src/sales-order-advance.ts";
import {
  salesInvoiceDraftPreviewView,
  salesInvoiceDraftView,
  type SalesInvoiceDraft,
} from "../../../packages/schemas/src/sales-invoice-draft.ts";
import {
  salesInvoiceIssuePreview,
  salesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue.ts";
import { salesRecordView } from "../../../packages/schemas/src/sales-record.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
  releaseIssuer,
} from "../src/modules/sales/service.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const today = new Date().toISOString().slice(0, 10);
const doc = (id: string) => `/sales/invoice-drafts/${id}`;
type Actor = "owner" | "editor" | "outsider";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.24 synthetic F06 final invoice with advance application",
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
        ORBIT_SALES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      app = await buildServer();
      fixture = await shippingFixture();
      vi.stubEnv("ORBIT_F06_ADVANCES_PROJECT_ID", fixture.projectId);
      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId: fixture.workspaceId,
          projectId: fixture.projectId,
          userId: fixture.people.editor!.id,
          moduleId: "finance",
          role: "none",
        },
      });
      issuerReleaseId = await fixture.run(async (tx, scope) => {
        await saveCompanyData(tx, scope, {
          version: 0,
          profile: {
            ...emptyCompanyProfile,
            legalName: "F06 Testaussteller Deutschland (fiktiv)",
            address: {
              ...emptyCompanyProfile.address,
              street: "1 Synthetic Street",
              postalCode: "00000",
              city: "Test City",
              country: "DE",
            },
          },
        });
        return (
          await releaseIssuer(tx, scope, {
            profileVersion: 1,
            confirmed: true,
            fields: ["legalName", "address"],
          })
        ).id;
      });
      for (const [index, actor] of (
        ["owner", "editor", "outsider"] as const
      ).entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.92.${90 + index}`,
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

    function call(
      method: "GET" | "POST",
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

    async function okay(response: ReturnType<typeof call>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }

    async function denied(
      response: ReturnType<typeof call>,
      status: number,
      code?: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      if (code) expect(result.json()).toMatchObject({ error: { code } });
    }

    async function fundedOrder(quantities: readonly number[]) {
      const order = await fixture.run(async (tx, scope) => {
        const item = await createStockItem(tx, scope, {
          sku: randomUUID(),
          variant: "Synthetic F06 goods",
          unit: "piece",
          location: "AP08.24",
        });
        await moveStock(tx, scope, item.id, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 10,
          reason: "Synthetic AP08.24 stock",
        });
        const template = fixture.offerInput;
        const offer = await createOffer(tx, scope, {
          ...template,
          externalKey: randomUUID(),
          snapshot: {
            ...template.snapshot,
            recipient: {
              ...template.snapshot.recipient,
              address: "1 Test Street\n00000 Test City",
            },
            destination: { kind: "delivery", country: "DE" },
            lines: [
              {
                ...template.snapshot.lines[0]!,
                itemId: item.id,
                quantity: 10,
                unitNet: "100.00",
              },
            ],
          },
        });
        await acceptOffer(tx, scope, offer.id);
        return createOrder(tx, scope, offer.id);
      });
      const { request } = salesOrderAdvanceView.parse(
        await okay(
          call("POST", `/sales/orders/${order.id}/advance-request`, {
            expectedVersion: order.version,
            required: "357.00",
          }),
        ),
      );
      const receiptsPath = `/order-advances/${request!.id}/receipts`;
      async function receive(amount: string, valueDate: string) {
        const receipt = financeAdvanceReceiptView.parse(
          await okay(
            call("POST", receiptsPath, {
              currency: "EUR",
              amount,
              valueDate,
              sourceReference: `F06-AP24-${randomUUID()}`,
            }),
          ),
        );
        await okay(
          call("POST", `${receiptsPath}/${receipt.id}/actions`, {
            kind: "allocate",
            requestKey: randomUUID(),
          }),
        );
        return receipt;
      }
      // Insertion order differs from the bank dates used by the FIFO rule.
      const second = await receive("257.00", "2026-12-11");
      const first = await receive("100.00", "2026-12-10");
      const lineId = order.lines[0]!.id;
      const deliveries = [];
      for (const quantity of quantities) {
        const booked = await okay(
          call("POST", `/sales/orders/${order.id}/delivery-assistant/preview`, {
            deliveredOn: today,
            lines: [{ lineId, quantity }],
          }),
        );
        const shipment = await okay(
          call("POST", `/sales/orders/${order.id}/delivery-assistant/book`, {
            deliveredOn: today,
            lines: [{ lineId, quantity }],
            approvalHash: booked.approvalHash,
            confirmed: true,
            externalKey: randomUUID(),
          }),
        );
        deliveries.push({
          deliveryId: shipment.id as string,
          lineId,
          quantity,
        });
      }
      return {
        orderId: order.id,
        requestId: request!.id,
        receiptsPath,
        first,
        second,
        deliveries,
      };
    }

    function draftInput(delivery: {
      deliveryId: string;
      lineId: string;
      quantity: number;
    }) {
      return {
        deliveryId: delivery.deliveryId,
        currency: "EUR",
        lines: [{ lineId: delivery.lineId, quantity: delivery.quantity }],
      };
    }

    async function draft(delivery: Parameters<typeof draftInput>[0]) {
      return salesInvoiceDraftView.parse(
        await okay(
          call("POST", "/sales/invoice-drafts", {
            ...draftInput(delivery),
            requestId: randomUUID(),
          }),
        ),
      );
    }

    function review(row: SalesInvoiceDraft, actor?: Actor) {
      return call(
        "POST",
        doc(row.id) + "/issue-preview",
        {
          expectedVersion: row.version,
          issuerReleaseId,
          issueDate: today,
          dueDate: today,
        },
        actor,
      );
    }

    async function booking(row: SalesInvoiceDraft) {
      const reviewed = salesInvoiceIssuePreview.parse(await okay(review(row)));
      return {
        reviewed,
        payload: {
          expectedVersion: row.version,
          issuerReleaseId,
          issueDate: today,
          dueDate: today,
          approvalHash: reviewed.approvalHash,
          confirmed: true,
          requestId: randomUUID(),
        },
      };
    }

    function issue(
      row: SalesInvoiceDraft,
      payload: Awaited<ReturnType<typeof booking>>["payload"],
      actor?: Actor,
    ) {
      return call("POST", doc(row.id) + "/issue", payload, actor);
    }

    async function readInvoice(id: string) {
      return salesRecordView.parse(
        await okay(call("GET", `/sales/records/invoice/${id}`)),
      );
    }

    function advances(id: string) {
      return fixture.run((tx) =>
        tx.financeAdvanceApplication.findMany({
          where: { requestId: id },
          select: {
            invoiceId: true,
            receiptId: true,
            grossMicros: true,
            netMicros: true,
            taxMicros: true,
            journalEntryId: true,
          },
        }),
      );
    }

    async function journal(entryId: string) {
      return fixture.run(async (tx) => {
        const lines = await tx.financeJournalLine.findMany({
          where: { entryId },
        });
        const accounts = await tx.financeAccount.findMany({
          where: { id: { in: lines.map(({ accountId }) => accountId) } },
        });
        return lines.map(({ accountId, side, amountMicros, currency }) => {
          const account = accounts.find(({ id }) => id === accountId)!;
          return [account.role ?? account.code, side, amountMicros, currency];
        });
      });
    }

    it("posts 1190 EUR with one 357 EUR application, identical open balances and a retained test PDF", async () => {
      const source = await fundedOrder([10]);
      const input = draftInput(source.deliveries[0]!);
      const preview = salesInvoiceDraftPreviewView.parse(
        await okay(
          call(
            "POST",
            `/sales/deliveries/${input.deliveryId}/invoice-draft-preview`,
            { currency: input.currency, lines: input.lines },
          ),
        ),
      );
      const expected = {
        currency: "EUR",
        profileVersion: "f06-v1",
        total: { net: "1000.00", tax: "190.00", gross: "1190.00" },
        applied: { net: "300.00", tax: "57.00", gross: "357.00" },
        remaining: { net: "700.00", tax: "133.00", gross: "833.00" },
        sources: [
          {
            receiptId: source.first.id,
            documentNumber: source.first.documentNumber,
            valueDate: source.first.valueDate,
            applied: { net: "84.03", tax: "15.97", gross: "100.00" },
          },
          {
            receiptId: source.second.id,
            documentNumber: source.second.documentNumber,
            valueDate: source.second.valueDate,
            applied: { net: "215.97", tax: "41.03", gross: "257.00" },
          },
        ],
      };
      expect(preview.advanceApplication).toEqual(expected);
      const row = await draft(source.deliveries[0]!);
      expect(row.advanceApplication).toEqual(expected);
      const salesOnly = await okay(
        call("GET", doc(row.id), undefined, "editor"),
      );
      expect(salesOnly.advanceApplication).toEqual(expected);
      expect(JSON.stringify(salesOnly)).not.toContain(
        source.first.sourceReference,
      );

      const { payload, reviewed } = await booking(row);
      expect(reviewed.advanceApplication).toEqual(expected);
      expect(await advances(source.requestId)).toHaveLength(0);

      const unauthorized = await issue(row, payload, "editor");
      expect([403, 404]).toContain(unauthorized.statusCode);
      vi.stubEnv("ORBIT_F06_ADVANCES_PROJECT_ID", fixture.otherProjectId);
      try {
        expect((await issue(row, payload)).statusCode).toBe(409);
      } finally {
        vi.stubEnv("ORBIT_F06_ADVANCES_PROJECT_ID", fixture.projectId);
      }
      expect(await advances(source.requestId)).toHaveLength(0);
      expect((await okay(call("GET", doc(row.id)))).status).toBe("draft");

      const vat = await fixture.run((tx) =>
        tx.financeAccount.findFirstOrThrow({
          where: { projectId: fixture.projectId, code: "F06-VAT" },
          select: { id: true },
        }),
      );
      async function changeVatCode(code: string) {
        await fixture.run((tx) =>
          tx.financeAccount.update({
            where: { id: vat.id },
            data: { code },
          }),
        );
      }
      const effects = () =>
        fixture.run(async (tx) => ({
          issued: await tx.financeIssuedInvoice.count(),
          invoices: await tx.financeInvoice.count(),
          journal: await tx.financeJournalEntry.count(),
          application: await tx.financeAdvanceApplication.count(),
        }));
      const before = await effects();
      await changeVatCode("F06-VAT-ORIGINAL");
      try {
        await denied(
          issue(row, payload),
          409,
          "FINANCE_ADVANCE_POSTING_ACCOUNTS_CHANGED",
        );
        expect(await effects()).toEqual(before);
      } finally {
        await changeVatCode("F06-VAT");
      }

      const issued = salesInvoiceIssueReceipt.parse(
        await okay(issue(row, payload)),
      );
      expect(await okay(issue(row, payload))).toEqual(issued);
      const archived = await readInvoice(issued.id);
      expect(archived.advanceApplication).toEqual(expected);
      expect(archived).toMatchObject({
        total: "1190.00",
        accountingStatus: "posted",
        settlement: {
          openAmountMicros: "833000000",
          totalMicros: "1190000000",
          payments: [],
        },
      });
      if (!archived.settlement || !("financeInvoiceId" in archived.settlement))
        throw new Error("Missing Finance posting");
      const financeId = archived.settlement.financeInvoiceId;
      const finance = await okay(call("GET", `/invoices/${financeId}`));
      expect(finance).toMatchObject({
        openAmountMicros: "833000000",
        totalMicros: "1190000000",
        allocations: [],
      });
      const purchase = await okay(
        call("GET", `/sales/records/order/${source.orderId}`),
      );
      expect(purchase.orderAdvance).toMatchObject({
        effective: "357.00",
        available: "0.00",
      });

      const applied = await advances(source.requestId);
      expect(applied).toHaveLength(2);
      expect(applied.every(({ invoiceId }) => invoiceId === financeId)).toBe(
        true,
      );
      expect(
        new Set(applied.map(({ journalEntryId }) => journalEntryId)).size,
      ).toBe(1);
      expect(await journal(finance.entryId)).toEqual(
        expect.arrayContaining([
          ["receivables", "debit", 1_190_000_000n, "EUR"],
          ["F06-REVENUE", "credit", 1_000_000_000n, "EUR"],
          ["F06-VAT", "credit", 190_000_000n, "EUR"],
        ]),
      );
      expect(await journal(applied[0]!.journalEntryId)).toEqual(
        expect.arrayContaining([
          ["receivables", "credit", 357_000_000n, "EUR"],
          ["F06-ADVANCES", "debit", 300_000_000n, "EUR"],
          ["F06-VAT", "debit", 57_000_000n, "EUR"],
        ]),
      );

      const pdfPath = `/sales/invoices/${issued.id}/pdf`;
      const pdf = await call("GET", pdfPath);
      expect(pdf.statusCode, pdf.body).toBe(200);
      expect(createHash("sha256").update(pdf.rawPayload).digest("hex")).toBe(
        issued.sha256,
      );
      const pdfLibrary = "pdfjs-dist/legacy/build/pdf.mjs";
      const { getDocument } = (await import(pdfLibrary)) as typeof PdfJs;
      const pdfDoc = getDocument({
        data: Uint8Array.from(pdf.rawPayload),
        verbosity: 0,
      });
      try {
        const document = await pdfDoc.promise;
        const contents = [];
        for (let index = 1; index <= document.numPages; index++) {
          const page = await document.getPage(index);
          const { items } = await page.getTextContent();
          contents.push(
            items.map((item) => ("str" in item ? item.str : "")).join(" "),
          );
        }
        const text = contents.join(" ");
        for (const value of [
          "TESTBELEG",
          "F06 Testaussteller Deutschland",
          "F06 Testkunde Deutschland",
          source.first.documentNumber,
          source.second.documentNumber,
        ])
          expect(text).toContain(value);
        expect(text).not.toContain("1 Synthetic Street");
        expect(text).not.toContain(source.first.sourceReference);
        for (const amount of [/1[., ]?190[.,]00/, /357[.,]00/, /833[.,]00/])
          expect(text).toMatch(amount);
      } finally {
        await pdfDoc.destroy();
      }

      await denied(
        call("GET", `/invoices/${financeId}`, undefined, "editor"),
        404,
      );
      await denied(call("GET", pdfPath, undefined, "outsider"), 404);
      await denied(
        call("GET", pdfPath, undefined, "owner", fixture.otherProjectId),
        404,
      );
      await denied(
        call("POST", `/invoices/${financeId}/void`, {
          version: finance.version,
          reason: "Synthetic correction",
        }),
        409,
      );
      for (const kind of ["deallocate", "reverse"] as const) {
        await denied(
          call("POST", `${source.receiptsPath}/${source.first.id}/actions`, {
            kind,
            requestKey: randomUUID(),
            ...(kind === "reverse" && {
              valueDate: today,
              reversalReference: randomUUID(),
            }),
          }),
          409,
        );
      }
      const accountId = await fixture.run(
        async (tx) =>
          (
            await tx.financeAccount.findFirstOrThrow({
              where: { projectId: fixture.projectId, code: "F06-BANK" },
            })
          ).id,
      );
      function payment(amountMicros: string, reference?: string) {
        return call("POST", "/payments", {
          direction: "incoming",
          accountId,
          date: today,
          currency: "EUR",
          amountMicros,
          ...(reference && { reference }),
          allocations: [{ invoiceId: financeId, amountMicros }],
        });
      }
      await denied(payment("833010000"), 422, "PAYMENT_OVER_ALLOCATED");
      await denied(
        payment("833000000", source.first.sourceReference),
        409,
        "FINANCE_ADVANCE_SOURCE_CONFLICT",
      );
      const paymentReference = `F06-AP24-PAID-${randomUUID()}`;
      await okay(payment("833000000", paymentReference));
      await denied(
        call("POST", source.receiptsPath, {
          currency: "EUR",
          amount: "833.00",
          valueDate: today,
          sourceReference: paymentReference,
        }),
        409,
        "FINANCE_ADVANCE_SOURCE_CONFLICT",
      );
      expect((await readInvoice(issued.id)).settlement).toMatchObject({
        status: "paid",
        openAmountMicros: "0",
      });
      expect((await readInvoice(issued.id)).advanceApplication).toEqual(
        expected,
      );
      expect((await call("GET", pdfPath)).rawPayload).toEqual(pdf.rawPayload);
    });

    it("uses the oldest receipt first and retains each remaining cent across partial invoices", async () => {
      const source = await fundedOrder([1, 9]);
      const firstDraft = await draft(source.deliveries[0]!);
      const firstReview = await booking(firstDraft);
      expect(firstReview.reviewed.advanceApplication).toMatchObject({
        applied: { net: "100.00", tax: "19.00", gross: "119.00" },
        remaining: { gross: "0.00" },
        sources: [
          {
            receiptId: source.first.id,
            applied: { net: "84.03", tax: "15.97", gross: "100.00" },
          },
          {
            receiptId: source.second.id,
            applied: { net: "15.97", tax: "3.03", gross: "19.00" },
          },
        ],
      });
      const firstIssue = await okay(issue(firstDraft, firstReview.payload));
      expect(await okay(issue(firstDraft, firstReview.payload))).toEqual(
        firstIssue,
      );
      const order = await okay(
        call("GET", `/sales/records/order/${source.orderId}`),
      );
      expect(order.orderAdvance).toMatchObject({
        effective: "357.00",
        available: "238.00",
      });

      const secondDraft = await draft(source.deliveries[1]!);
      const secondReview = await booking(secondDraft);
      expect(secondReview.reviewed.advanceApplication).toMatchObject({
        applied: { net: "200.00", tax: "38.00", gross: "238.00" },
        remaining: { net: "700.00", tax: "133.00", gross: "833.00" },
        sources: [
          {
            receiptId: source.second.id,
            applied: { net: "200.00", tax: "38.00", gross: "238.00" },
          },
        ],
      });
      const secondIssue = await okay(issue(secondDraft, secondReview.payload));
      expect((await readInvoice(secondIssue.id)).settlement).toMatchObject({
        openAmountMicros: "833000000",
      });
      const applied = await advances(source.requestId);
      expect(applied).toHaveLength(3);
      expect(applied.reduce((sum, item) => sum + item.grossMicros, 0n)).toBe(
        357_000_000n,
      );
      expect(applied.reduce((sum, item) => sum + item.netMicros, 0n)).toBe(
        300_000_000n,
      );
      expect(applied.reduce((sum, item) => sum + item.taxMicros, 0n)).toBe(
        57_000_000n,
      );
    });

    it("rejects the stale credit approval of parallel drafts for distinct delivered quantities", async () => {
      const source = await fundedOrder([1, 9]);
      const drafts = await Promise.all(source.deliveries.map(draft));
      const reviews = await Promise.all(drafts.map(booking));
      const attempts = await Promise.all(
        drafts.map((row, index) => issue(row, reviews[index]!.payload)),
      );
      expect(attempts.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      const failure = attempts.find(({ statusCode }) => statusCode === 409)!;
      expect(failure.json()).toMatchObject({
        error: { code: "SALES_INVOICE_ISSUE_APPROVAL_CONFLICT" },
      });
      const winnerIndex = attempts.findIndex(
        ({ statusCode }) => statusCode === 200,
      );
      const loser = drafts[1 - winnerIndex]!;
      const issued = salesInvoiceIssueReceipt.parse(
        attempts[winnerIndex]!.json(),
      );
      expect(
        await okay(issue(drafts[winnerIndex]!, reviews[winnerIndex]!.payload)),
      ).toEqual(issued);
      expect((await okay(call("GET", doc(loser.id)))).status).toBe("draft");
      const refreshed = await booking(loser);
      const second = await okay(issue(loser, refreshed.payload));
      const [winnerRecord, refreshedRecord] = await Promise.all([
        readInvoice(issued.id),
        readInvoice(second.id),
      ]);
      const applied = await advances(source.requestId);
      expect(applied.reduce((sum, item) => sum + item.grossMicros, 0n)).toBe(
        357_000_000n,
      );
      expect(
        [winnerRecord, refreshedRecord]
          .map((record) =>
            BigInt(
              record.settlement && "openAmountMicros" in record.settlement
                ? (record.settlement.openAmountMicros ?? "-1")
                : "-1",
            ),
          )
          .reduce((sum, amount) => sum + amount, 0n),
      ).toBe(833_000_000n);
    });
  },
);
