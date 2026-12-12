import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, Prisma } from "../../../packages/db/src/index.ts";
import {
  financeRefundActionReceipt,
  financeRefundContext,
} from "../../../packages/schemas/src/finance-refunds.ts";
import { createInvoice } from "../src/modules/finance/invoices.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import { salesInvoiceDraftView } from "../../../packages/schemas/src/sales-invoice-draft.ts";
import {
  salesInvoiceIssueOptions,
  salesInvoiceIssuePreview,
  salesInvoiceIssueReceipt,
  type SalesInvoiceIssueInput,
} from "../../../packages/schemas/src/sales-invoice-issue.ts";
import {
  archivePaymentCondition,
  createPaymentCondition,
  paymentCalendarDeadline,
} from "../src/modules/finance/payment-conditions.ts";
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

type Actor = "owner" | "editor" | "viewer";
const today = new Date().toISOString().slice(0, 10);
const draftPath = (id: string) => `/invoice-drafts/${id}`;

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.19 atomic issuance of versioned Sales invoice drafts",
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
      })) {
        vi.stubEnv(key, value);
      }
      app = await buildServer();
      fixture = await shippingFixture();
      issuerReleaseId = await issuer("Synthetic invoice issuer", 0);
      for (const [index, actor] of (
        ["owner", "editor", "viewer"] as const
      ).entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${200 + index}`,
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
      modulePath = "/sales",
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}/finance${modulePath}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(actor)!,
        },
        payload,
      });
    }

    async function okay(
      response: ReturnType<typeof call> | Awaited<ReturnType<typeof call>>,
    ) {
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

    async function issuer(legalName: string, version: number) {
      return fixture.run(async (tx, s) => {
        await saveCompanyData(tx, s, {
          version,
          profile: {
            ...emptyCompanyProfile,
            legalName,
            address: {
              ...emptyCompanyProfile.address,
              street: "1 Synthetic Street",
              city: "Test City",
              country: "DE",
            },
          },
        });
        const released = await releaseIssuer(tx, s, {
          profileVersion: version + 1,
          confirmed: true,
          fields: ["legalName", "address"],
        });
        return released.id;
      });
    }

    async function delivered(quantity = 6, termId?: string, currency = "EUR") {
      return fixture.run(async (tx, s) => {
        const item = await createStockItem(tx, s, {
          sku: randomUUID(),
          variant: "Synthetic issuance item",
          unit: "piece",
          location: "AP08.19",
        });
        await moveStock(tx, s, item.id, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: quantity,
          reason: "Synthetic AP08.19 receipt",
        });
        const template = fixture.offerInput;
        const offer = await createOffer(tx, s, {
          ...template,
          externalKey: randomUUID(),
          ...(termId && { paymentConditions: { termId } }),
          snapshot: {
            ...template.snapshot,
            currency,
            destination: { kind: "delivery", country: "DE" },
            lines: [
              { ...template.snapshot.lines[0]!, itemId: item.id, quantity },
            ],
          },
        });
        await acceptOffer(tx, s, offer.id);
        const order = await createOrder(tx, s, offer.id);
        const lineId = order.lines[0]!.id;
        const lines = [{ lineId, quantity }];
        await reserve(tx, s, order.id, { externalKey: randomUUID(), lines });
        const delivery = await deliver(tx, s, order.id, {
          externalKey: randomUUID(),
          deliveredOn: today,
          lines,
        });
        return { deliveryId: delivery.id, lineId, orderId: order.id };
      });
    }

    async function create(
      source: Awaited<ReturnType<typeof delivered>>,
      quantity: number,
      currency = "EUR",
    ) {
      return salesInvoiceDraftView.parse(
        await okay(
          call("POST", "/invoice-drafts", {
            deliveryId: source.deliveryId,
            requestId: randomUUID(),
            currency,
            lines: [{ lineId: source.lineId, quantity }],
          }),
        ),
      );
    }

    const effectiveDates = () => ({ issueDate: today, dueDate: today });
    const input = (expectedVersion: number): SalesInvoiceIssueInput => ({
      expectedVersion,
      issuerReleaseId,
      ...effectiveDates(),
    });

    async function approval(
      id: string,
      fields: SalesInvoiceIssueInput,
      actor: Actor = "owner",
    ) {
      const response = await call(
        "POST",
        draftPath(id) + "/issue-preview",
        fields,
        actor,
      );
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      return salesInvoiceIssuePreview.parse(response.json());
    }

    async function effects() {
      return fixture.run(async (tx) => ({
        invoices: await tx.financeIssuedInvoice.count(),
        allocations: await tx.salesInvoiceAllocation.count(),
        journals: await tx.financeDocumentHandoff.count(),
        receivables: await tx.financeInvoice.count(),
        stockMoves: await tx.financeStockMovement.count(),
      }));
    }

    it("allocates only once under concurrent approvals and replays the same actor-bound receipt", async () => {
      const source = await delivered();
      const [a, b] = await Promise.all([create(source, 4), create(source, 4)]);
      const options = salesInvoiceIssueOptions.parse(
        await okay(call("GET", draftPath(a.id) + "/issue-options")),
      );
      expect(options).toMatchObject({
        issueDate: today,
        dueDate: null,
        issuers: [{ id: issuerReleaseId, name: "Synthetic invoice issuer" }],
      });
      const snapshotBefore = await effects();
      const approvals = await Promise.all(
        [a, b].map((draft) => approval(draft.id, input(draft.version))),
      );
      expect(approvals[0]!.totals).toEqual({
        net: "80.00",
        tax: "15.20",
        gross: "95.20",
      });
      expect(await effects()).toEqual(snapshotBefore);
      const requests = approvals.map(({ draftVersion, approvalHash }) => ({
        ...input(draftVersion),
        approvalHash,
        requestId: randomUUID(),
        confirmed: true,
      }));
      const responses = await Promise.all(
        [a, b].map((draft, index) =>
          call("POST", draftPath(draft.id) + "/issue", requests[index]),
        ),
      );
      expect(
        responses.map(({ statusCode }) => statusCode).sort(),
        responses.map(({ body }) => body).join("\n"),
      ).toEqual([200, 409]);
      const won = responses.findIndex(({ statusCode }) => statusCode === 200);
      const [winner, loser] = won === 0 ? [a, b] : [b, a];
      const receipt = salesInvoiceIssueReceipt.parse(responses[won]!.json());
      expect(responses[1 - won]!.json()).toMatchObject({
        error: { code: "SALES_INVOICE_ISSUE_SOURCE_CHANGED" },
      });
      expect(receipt.draftId).toBe(winner.id);
      expect(receipt.number).toMatch(/^INV-[0-9]{4}-[0-9]{6}$/u);
      const booking = requests[won]!;
      const issuedPath = draftPath(winner.id) + "/issue";
      expect(await okay(call("POST", issuedPath, booking))).toEqual(receipt);
      await denied(
        call("POST", issuedPath, { ...booking, approvalHash: "0".repeat(64) }),
        409,
        "RETRY_CONFLICT",
      );
      await denied(
        call("POST", draftPath(loser.id) + "/issue", booking),
        409,
        "RETRY_CONFLICT",
      );
      await denied(
        call("POST", issuedPath, booking, "editor"),
        409,
        "RETRY_CONFLICT",
      );
      await denied(
        call("POST", issuedPath, { ...booking, requestId: randomUUID() }),
        409,
        "SALES_INVOICE_DRAFT_ALREADY_ISSUED",
      );
      expect(await okay(call("GET", draftPath(winner.id)))).toMatchObject({
        id: winner.id,
        status: "issued",
        version: winner.version + 1,
        issuedInvoiceId: receipt.id,
      });
      expect(await okay(call("GET", draftPath(loser.id)))).toMatchObject({
        id: loser.id,
        status: "draft",
        version: loser.version,
      });
      expect(await effects()).toEqual({
        ...snapshotBefore,
        invoices: snapshotBefore.invoices + 1,
        allocations: snapshotBefore.allocations + 1,
      });
      await fixture.run(async (tx) => {
        const issue = await tx.financeIssuedInvoice.findUniqueOrThrow({
          where: { id: receipt.id },
        });
        expect(issue).toMatchObject({
          deliveryId: null,
          invoiceId: null,
          snapshot: {
            draftId: winner.id,
            deliveryId: source.deliveryId,
            total: "95.20",
          },
        });
        const rows = await tx.salesInvoiceAllocation.findMany({
          where: { invoiceId: receipt.id },
        });
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          invoiceLineId: source.lineId,
          orderId: source.orderId,
          orderLineId: source.lineId,
          deliveryId: source.deliveryId,
          amount: "80.00",
          tax: "15.20",
        });
        expect(rows[0]!.quantity.toString()).toBe("4");
      });
      const balance = await okay(
        call("GET", `/deliveries/${source.deliveryId}/invoice-draft-context`),
      );
      expect(balance.lines).toMatchObject([
        { lineId: source.lineId, invoiced: 4, available: 2 },
      ]);
    });

    it("rejects foreign issuers, invalid PDF text, stale approval and revoked write rights without partial writes", async () => {
      const source = await delivered();
      const draft = await create(source, 2);
      const path = draftPath(draft.id);
      const unsupportedIssuer = await issuer("Synthetic issuer 😀", 1);
      const snapshotBefore = await effects();
      await denied(
        call("POST", path + "/issue-preview", {
          ...input(draft.version),
          issuerReleaseId: unsupportedIssuer,
        }),
        422,
        "INVOICE_PDF_CHARACTER_UNSUPPORTED",
      );
      await denied(
        call("POST", path + "/issue-preview", {
          ...input(draft.version),
          issuerReleaseId: randomUUID(),
        }),
        409,
        "SALES_INVOICE_ISSUE_ISSUER_UNAVAILABLE",
      );
      await denied(
        call("POST", path + "/issue-preview", {
          ...input(draft.version),
          issueDate: "2001-01-01",
        }),
        422,
        "SALES_INVOICE_ISSUE_DATE_BEFORE_DELIVERY",
      );
      await denied(
        call("POST", path + "/issue-preview", input(draft.version), "viewer"),
        403,
        "FORBIDDEN",
      );
      const editorApproval = await approval(
        draft.id,
        input(draft.version),
        "editor",
      );
      const booking = {
        ...input(draft.version),
        approvalHash: editorApproval.approvalHash,
        confirmed: true,
        requestId: randomUUID(),
      };
      await denied(
        call("POST", path + "/issue", booking),
        409,
        "SALES_INVOICE_ISSUE_APPROVAL_CONFLICT",
      );

      await authDb.projectMember.updateMany({
        where: {
          projectId: fixture.projectId,
          userId: fixture.people.editor!.id,
        },
        data: { role: "viewer" },
      });
      try {
        await denied(
          call("POST", path + "/issue", booking, "editor"),
          403,
          "FORBIDDEN",
        );
      } finally {
        await authDb.projectMember.updateMany({
          where: {
            projectId: fixture.projectId,
            userId: fixture.people.editor!.id,
          },
          data: { role: "editor" },
        });
      }

      const ownerApproval = await approval(draft.id, input(draft.version));
      await denied(
        call("POST", path + "/issue", {
          ...booking,
          approvalHash: ownerApproval.approvalHash,
          dueDate: "9999-12-31",
        }),
        409,
        "SALES_INVOICE_ISSUE_APPROVAL_CONFLICT",
      );
      const patched = await okay(
        call("PATCH", path, {
          expectedVersion: draft.version,
          currency: "EUR",
          lines: [{ lineId: source.lineId, quantity: 1 }],
        }),
      );
      await denied(
        call("POST", path + "/issue", {
          ...booking,
          approvalHash: ownerApproval.approvalHash,
        }),
        409,
        "SALES_INVOICE_DRAFT_CONFLICT",
      );
      expect(await okay(call("GET", path))).toMatchObject({
        status: "draft",
        id: draft.id,
        version: draft.version + 1,
      });
      expect(patched.version).toBe(draft.version + 1);

      // Simulate an inconsistent retained proposal without changing its sources.
      const current = salesInvoiceDraftView.parse(patched);
      await fixture.run(async (tx) => {
        const row = await tx.salesInvoiceDraft.findUniqueOrThrow({
          where: { id: draft.id },
        });
        await tx.salesInvoiceDraft.update({
          where: { id: draft.id },
          data: {
            version: { increment: 1 },
            snapshot: {
              ...(row.snapshot as object),
              totals: { ...current.totals, gross: "0.01" },
            },
          },
        });
      });
      const stale = input(current.version + 1);
      await denied(
        call("POST", path + "/issue-preview", stale),
        409,
        "SALES_INVOICE_ISSUE_SOURCE_CHANGED",
      );
      await denied(
        call("POST", path + "/issue", {
          ...booking,
          ...stale,
          approvalHash: ownerApproval.approvalHash,
        }),
        409,
        "SALES_INVOICE_ISSUE_SOURCE_CHANGED",
      );
      expect(await effects()).toEqual(snapshotBefore);
    });

    it("uses the frozen payment term to schedule installments after the term is archived", async () => {
      const term = await fixture.run((tx, s) =>
        createPaymentCondition(tx, s, {
          kind: "term",
          code: "AP08-19-INSTALLMENTS",
          name: "Synthetic installment term",
          validFrom: null,
          validUntil: null,
          dueDays: 30,
          discount: null,
          installments: [
            { days: 10, basisPoints: 2500 },
            { days: 30, basisPoints: 7500 },
          ],
        }),
      );
      const source = await delivered(2, term.id);
      const draft = await create(source, 2);
      await fixture.run((tx, s) =>
        archivePaymentCondition(tx, s, term.id, {
          version: term.version,
        }),
      );
      const path = draftPath(draft.id);
      const fields = {
        issuerReleaseId,
        expectedVersion: draft.version,
        issueDate: today,
      };
      const deadline = paymentCalendarDeadline(today, 30);
      const response = await okay(call("GET", path + "/issue-options"));
      expect(response.dueDate).toBe(deadline);
      await denied(
        call("POST", path + "/issue-preview", {
          ...fields,
          dueDate: today,
        }),
        422,
        "PAYMENT_INSTALLMENT_DEADLINE_MISMATCH",
      );
      const verified = await approval(draft.id, fields);
      expect(verified.dueDate).toBe(deadline);
      const receipt = salesInvoiceIssueReceipt.parse(
        await okay(
          call("POST", path + "/issue", {
            ...fields,
            approvalHash: verified.approvalHash,
            confirmed: true,
            requestId: randomUUID(),
          }),
        ),
      );
      const row = await fixture.run((tx) =>
        tx.financeIssuedInvoice.findUniqueOrThrow({
          where: { id: receipt.id },
        }),
      );
      expect(row.snapshot).toMatchObject({
        dueDateSource: "term",
        dueDate: deadline,
        paymentConditions: {
          term: { id: term.id, name: term.name, dueDays: 30 },
        },
        installments: [
          { dueOn: paymentCalendarDeadline(today, 10), amount: "11.90" },
          { dueOn: deadline, amount: "35.70" },
        ],
        total: "47.60",
      });
    });

    it("issues with Finance disabled, then posts once with frozen amounts and archived PDF bytes", async () => {
      const source = await delivered();
      const draft = await create(source, 1);
      const baseline = await effects();
      vi.stubEnv("ORBIT_FINANCE", "false");
      const draftIssue = draftPath(draft.id) + "/issue";
      const fields = input(draft.version);
      const { approvalHash } = await approval(draft.id, fields);
      const attempt = {
        ...fields,
        approvalHash,
        confirmed: true,
        requestId: randomUUID(),
      };
      const receipt = salesInvoiceIssueReceipt.parse(
        await okay(call("POST", draftIssue, attempt)),
      );
      const path = `/invoices/${receipt.id}`;
      const financePath = path + "/accounting";
      expect(
        (await okay(call("GET", `/records/invoice/${receipt.id}`))).settlement,
      ).toEqual({ status: "not_posted", canRecordPayment: false });
      const pdfBefore = await call("GET", path + "/pdf");
      expect(pdfBefore.statusCode, pdfBefore.body).toBe(200);
      expect(
        createHash("sha256").update(pdfBefore.rawPayload).digest("hex"),
      ).toBe(receipt.sha256);
      expect(await effects()).toEqual({
        ...baseline,
        invoices: baseline.invoices + 1,
        allocations: baseline.allocations + 1,
      });
      expect((await call("POST", financePath, {})).statusCode).toBe(404);

      vi.stubEnv("ORBIT_FINANCE", "true");
      const [posted, replay] = await Promise.all([
        call("POST", financePath, {}),
        call("POST", financePath, {}),
      ]);
      expect(posted.statusCode, posted.body).toBe(200);
      expect(replay.statusCode, replay.body).toBe(200);
      expect(posted.json()).toMatchObject({
        id: receipt.id,
        accountingStatus: "posted",
        sha256: receipt.sha256,
      });
      expect(replay.json().invoiceId).toBe(posted.json().invoiceId);
      expect(await okay(call("POST", draftIssue, attempt))).toEqual(receipt);

      await fixture.run(async (tx) => {
        const receivable = await tx.financeInvoice.findUniqueOrThrow({
          where: { id: posted.json().invoiceId },
        });
        expect(receivable).toMatchObject({
          totalMicros: 23_800_000n,
          currency: "EUR",
        });
        expect(
          await tx.financeDocumentHandoff.count({
            where: { sourceDocumentId: receipt.id },
          }),
        ).toBe(1);
      });
      expect((await call("GET", path + "/pdf")).rawPayload).toEqual(
        pdfBefore.rawPayload,
      );
    });
    it("projects AP08.22 owner balances, currency and reversal history across Sales records", async () => {
      const finance = (
        method: "GET" | "POST",
        path: string,
        payload?: object,
        actor: Actor = "owner",
      ) => call(method, path, payload, actor, fixture.projectId, "");
      await okay(
        finance("POST", "/fx-rates", {
          date: today,
          currency: "USD",
          perEur: "1.100000",
        }),
      );
      const accountId = (await okay(finance("GET", "/accounts"))).items.find(
        ({ code }: { code: string }) => code === "1000",
      ).id;
      const partnerId = await fixture.run(
        async (tx) =>
          (
            await tx.crmCompany.findUniqueOrThrow({
              where: { id: fixture.companies.customerA!.id },
            })
          ).counterpartyId!,
      );
      const history = `/partners/${partnerId}/history?kind=invoice&limit=100`;
      const issue = async (currency: string) => {
        const source = await delivered(5, undefined, currency);
        const draft = await create(source, 5, currency);
        const fields = input(draft.version);
        const { approvalHash } = await approval(draft.id, fields);
        const receipt = salesInvoiceIssueReceipt.parse(
          await okay(
            call("POST", draftPath(draft.id) + "/issue", {
              ...fields,
              approvalHash,
              confirmed: true,
              requestId: randomUUID(),
            }),
          ),
        );
        const posted = await okay(
          call("POST", `/invoices/${receipt.id}/accounting`, {}),
        );
        return {
          invoiceId: posted.invoiceId as string,
          salesId: receipt.id,
          ...source,
        };
      };
      const eur = await issue("EUR");
      const usd = await issue("USD");
      const paymentsPath = "/payments";
      const invoicePath = `/records/invoice/${eur.salesId}`;
      const orderPath = `/records/order/${eur.orderId}`;
      async function projection(actor: Actor = "owner") {
        const [invoice, order, customer] = await Promise.all([
          okay(call("GET", invoicePath, undefined, actor)),
          okay(call("GET", orderPath, undefined, actor)),
          okay(call("GET", history, undefined, actor)),
        ]);
        const toInvoice = ({ id }: { id: string }) => id === eur.salesId;
        expect(order.relatedDocuments.find(toInvoice).settlement).toEqual(
          invoice.settlement,
        );
        expect(customer.items.find(toInvoice).settlement).toEqual(
          invoice.settlement,
        );
        return { settlement: invoice.settlement, customer };
      }
      const baseline = {
        status: "unpaid",
        financeInvoiceId: eur.invoiceId,
        currency: "EUR",
        totalMicros: "119000000",
        openAmountMicros: "119000000",
        payments: [],
        canRecordPayment: true,
      };
      expect((await projection()).settlement).toEqual(baseline);

      const payment = (amountMicros: string) => ({
        direction: "incoming",
        accountId,
        date: today,
        currency: "EUR",
        amountMicros,
        allocations: [{ invoiceId: eur.invoiceId, amountMicros }],
      });
      const partial = await okay(
        finance("POST", paymentsPath, payment("40000000")),
      );
      const settled = await projection();
      expect(settled.settlement).toMatchObject({
        ...baseline,
        status: "partially_paid",
        openAmountMicros: "79000000",
        payments: [
          { bookedOn: today, amountMicros: "40000000", voidedAt: null },
        ],
      });
      expect(
        settled.customer.items.find(
          ({ id }: { id: string }) => id === usd.salesId,
        ).settlement,
      ).toMatchObject({ currency: "USD", openAmountMicros: "119000000" });
      expect(Object.keys(settled.customer).sort()).toEqual(["items", "next"]);

      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId: fixture.workspaceId,
          projectId: fixture.projectId,
          userId: fixture.people.editor!.id,
          moduleId: "finance",
          role: "none",
        },
      });
      try {
        expect((await projection("editor")).settlement).toEqual({
          status: "unavailable",
          canRecordPayment: false,
        });
        expect(
          (await finance("POST", paymentsPath, payment("79000000"), "editor"))
            .statusCode,
        ).toBe(404);
        await authDb.projectMemberModuleRole.updateMany({
          where: {
            projectId: fixture.projectId,
            userId: fixture.people.editor!.id,
            moduleId: "finance",
          },
          data: { role: "viewer" },
        });
        expect((await projection("editor")).settlement).toEqual({
          status: "unavailable",
          canRecordPayment: false,
        });
        expect(
          (await finance("POST", paymentsPath, payment("79000000"), "editor"))
            .statusCode,
        ).toBe(403);
      } finally {
        await authDb.projectMemberModuleRole.deleteMany({
          where: {
            projectId: fixture.projectId,
            userId: fixture.people.editor!.id,
            moduleId: "finance",
          },
        });
      }
      vi.stubEnv("ORBIT_FINANCE", "false");
      try {
        expect((await projection()).settlement).toEqual({
          status: "unavailable",
          canRecordPayment: false,
        });
      } finally {
        vi.stubEnv("ORBIT_FINANCE", "true");
      }
      expect((await projection("editor")).settlement).toMatchObject({
        status: "partially_paid",
        openAmountMicros: "79000000",
        canRecordPayment: true,
      });
      expect(
        (await call("GET", invoicePath, undefined, "viewer")).statusCode,
      ).toBe(403);
      expect(
        (await finance("POST", paymentsPath, payment("79000000"), "viewer"))
          .statusCode,
      ).toBe(403);
      expect(
        (
          await call(
            "GET",
            invoicePath,
            undefined,
            "owner",
            fixture.otherProjectId,
          )
        ).statusCode,
      ).toBe(404);

      const full = await okay(
        finance("POST", paymentsPath, payment("79000000")),
      );
      expect((await projection()).settlement).toMatchObject({
        status: "paid",
        openAmountMicros: "0",
        canRecordPayment: false,
      });
      for (const id of [full.paymentId, partial.paymentId])
        await okay(
          finance("POST", `/payments/${id}/void`, {
            reason: "Synthetic reversal",
          }),
        );
      expect((await projection()).settlement).toMatchObject({
        ...baseline,
        payments: [
          { amountMicros: expect.any(String), voidedAt: expect.any(String) },
          { amountMicros: expect.any(String), voidedAt: expect.any(String) },
        ],
      });
      const usdDetail = await okay(
        finance("GET", `/invoices/${usd.invoiceId}`),
      );
      await okay(
        finance("POST", `/invoices/${usd.invoiceId}/void`, {
          version: usdDetail.version,
          reason: "Synthetic correction",
        }),
      );
      expect(
        (await okay(call("GET", `/records/invoice/${usd.salesId}`))).settlement,
      ).toMatchObject({
        status: "corrected",
        currency: "USD",
        openAmountMicros: null,
        canRecordPayment: false,
      });
    });

    it("books AP08.25 on a paid original and serializes competing correction claims", async () => {
      const finance = (
        method: "GET" | "POST",
        path: string,
        payload?: object,
      ) => call(method, path, payload, "owner", fixture.projectId, "");
      const source = await delivered(50);
      const draft = await create(source, 50);
      const fields = input(draft.version);
      const { approvalHash } = await approval(draft.id, fields);
      const receipt = salesInvoiceIssueReceipt.parse(
        await okay(
          call("POST", draftPath(draft.id) + "/issue", {
            ...fields,
            approvalHash,
            confirmed: true,
            requestId: randomUUID(),
          }),
        ),
      );
      const invoicePath = "/invoices/" + receipt.id;
      const posted = await okay(call("POST", invoicePath + "/accounting", {}));
      const pdfBefore = await call("GET", invoicePath + "/pdf");
      expect(pdfBefore.statusCode, pdfBefore.body).toBe(200);
      const postedPath = "/invoices/" + posted.invoiceId;
      expect((await okay(finance("GET", postedPath))).totalMicros).toBe(
        "1190000000",
      );
      const accountId = (await okay(finance("GET", "/accounts"))).items.find(
        ({ code }: { code: string }) => code === "1000",
      ).id;
      const payment = await okay(
        finance("POST", "/payments", {
          direction: "incoming",
          accountId,
          date: today,
          currency: "EUR",
          amountMicros: "1190000000",
          allocations: [
            { invoiceId: posted.invoiceId, amountMicros: "1190000000" },
          ],
        }),
      );

      const effectsBefore = await effects();
      const corrections = invoicePath + "/corrections";
      const context = await okay(call("GET", corrections));
      expect(context).toMatchObject({
        canBook: true,
        lines: [{ availableQuantity: "50", availableNetMicros: "1000000000" }],
      });
      const positionId = context.lines[0].positionId;
      const proposal = (quantity: string) => ({
        kind: "quantity",
        taxTreatment: "original_tax",
        issueDate: today,
        reason: "Synthetic approved original quantity correction",
        lines: [{ positionId, quantity }],
      });
      async function reviewed(quantity: string) {
        const input = proposal(quantity);
        const preview = await okay(
          call("POST", corrections + "/preview", input),
        );
        return {
          ...input,
          approvalHash: preview.approvalHash,
          confirmed: true,
          requestId: randomUUID(),
        };
      }
      const confirmed = await reviewed("10");
      const correction = await okay(call("POST", corrections, confirmed));
      expect(correction).toMatchObject({
        originalInvoiceId: receipt.id,
        totalMicros: "238000000",
        appliedAmountMicros: "0",
        appliedCreditInvoiceId: null,
        customerCreditAmountMicros: "238000000",
      });
      expect(await okay(call("POST", corrections, confirmed))).toEqual(
        correction,
      );
      expect(
        await okay(
          finance("GET", "/invoices/" + correction.customerCreditInvoiceId),
        ),
      ).toMatchObject({
        kind: "credit_note",
        creditsInvoiceId: null,
        openAmountMicros: "238000000",
        allocations: [],
      });

      const first = await reviewed("30");
      const second = await reviewed("30");
      const competing = await Promise.all([
        call("POST", corrections, first),
        call("POST", corrections, second),
      ]);
      expect(competing.map((response) => response.statusCode).sort()).toEqual([
        200, 409,
      ]);
      const rejected = competing.find(({ statusCode }) => statusCode === 409)!;
      expect(rejected.json()).toMatchObject({
        error: { code: "SALES_INVOICE_CORRECTION_EXCEEDS_ORIGINAL" },
      });
      expect(await okay(call("GET", corrections))).toMatchObject({
        lines: [{ availableQuantity: "10", availableNetMicros: "200000000" }],
        corrections: expect.any(Array),
      });
      expect((await okay(call("GET", corrections))).corrections).toHaveLength(
        2,
      );
      expect(await okay(finance("GET", postedPath))).toMatchObject({
        status: "paid",
        openAmountMicros: "0",
        allocations: [
          {
            paymentId: payment.paymentId,
            amountMicros: "1190000000",
            voidedAt: null,
          },
        ],
      });
      const effectsAfter = await effects();
      expect(effectsAfter).toMatchObject({
        invoices: effectsBefore.invoices,
        allocations: effectsBefore.allocations,
        stockMoves: effectsBefore.stockMoves,
      });
      expect((await call("GET", invoicePath + "/pdf")).rawPayload).toEqual(
        pdfBefore.rawPayload,
      );

      const unrelatedCredit = await fixture.run(async (tx, s) => {
        const partner = await tx.crmCompany.findUniqueOrThrow({
          where: { id: fixture.companies.customerB!.id },
        });
        return createInvoice(tx, s, {
          kind: "credit_note",
          direction: "receivable",
          counterpartyId: partner.counterpartyId!,
          issueDate: today,
          currency: "EUR",
          lines: [
            {
              description: "Synthetic unrelated credit",
              amount: "200.00",
              tax: "38.00",
              categoryId: fixture.categoryId,
              allocation: [],
            },
          ],
        });
      });
      await expect(
        fixture.run(async (tx) => {
          const retained = await tx.salesInvoiceCorrection.findUniqueOrThrow({
            where: { id: correction.id },
          });
          return tx.salesInvoiceCorrection.create({
            data: {
              ...retained,
              id: randomUUID(),
              requestId: randomUUID(),
              number: retained.number + "-unrelated",
              lines: retained.lines as Prisma.InputJsonArray,
              customerCreditInvoiceId: unrelatedCredit.invoiceId,
            },
          });
        }),
      ).rejects.toThrow(/matching Finance postings/u);
    });

    const refundFinance = (
      method: "GET" | "POST",
      path: string,
      data?: object,
      actor: Actor = "owner",
      projectId = fixture.projectId,
    ) => call(method, path, data, actor, projectId, "");

    async function readRefunds(invoiceId: string) {
      return financeRefundContext.parse(
        await okay(refundFinance("GET", `/invoices/${invoiceId}/refunds`)),
      );
    }

    async function refundBankAccount() {
      const accounts = (await okay(refundFinance("GET", "/accounts")))
        .items as {
        id: string;
        code: string;
      }[];
      return accounts.find(({ code }) => code === "1000")!.id;
    }

    it("AP08.29 tracks a paid correction until confirmed refund and consumes its 238 EUR once", async () => {
      const source = await delivered(10);
      const draft = await create(source, 10);
      const fields = input(draft.version);
      const { approvalHash } = await approval(draft.id, fields);
      const invoice = salesInvoiceIssueReceipt.parse(
        await okay(
          call("POST", draftPath(draft.id) + "/issue", {
            ...fields,
            approvalHash,
            confirmed: true,
            requestId: randomUUID(),
          }),
        ),
      );
      const invoicePath = "/invoices/" + invoice.id;
      const posted = await okay(call("POST", invoicePath + "/accounting", {}));
      const accountId = await refundBankAccount();
      const originalPayment = await okay(
        refundFinance("POST", "/payments", {
          direction: "incoming",
          accountId,
          date: today,
          currency: "EUR",
          amountMicros: "238000000",
          allocations: [
            { invoiceId: posted.invoiceId, amountMicros: "238000000" },
          ],
        }),
      );
      const corrections = invoicePath + "/corrections";
      const before = await okay(call("GET", corrections));
      const correctionInput = {
        kind: "quantity",
        taxTreatment: "original_tax",
        issueDate: today,
        reason: "Synthetic approved refund test correction",
        lines: [{ positionId: before.lines[0].positionId, quantity: "10" }],
      };
      const preview = await okay(
        call("POST", corrections + "/preview", correctionInput),
      );
      const correction = await okay(
        call("POST", corrections, {
          ...correctionInput,
          approvalHash: preview.approvalHash,
          confirmed: true,
          requestId: randomUUID(),
        }),
      );
      const creditId = correction.customerCreditInvoiceId as string;
      expect(correction.customerCreditAmountMicros).toBe("238000000");
      expect(await readRefunds(creditId)).toMatchObject({
        openMicros: "238000000",
        reservedMicros: "0",
        availableMicros: "238000000",
        intents: [],
      });
      const refunds = `/invoices/${creditId}/refunds`;
      const salesRefunds = async (actor: Actor = "owner") =>
        (
          await okay(call("GET", corrections, undefined, actor))
        ).corrections.find(({ id }: { id: string }) => id === correction.id)
          .refunds;
      expect(await salesRefunds()).toEqual({
        refundableAmountMicros: "238000000",
        intents: [],
      });
      const genericPayment = {
        direction: "outgoing",
        accountId,
        date: today,
        currency: "EUR",
        amountMicros: "238000000",
        allocations: [{ invoiceId: creditId, amountMicros: "238000000" }],
      };
      await denied(
        refundFinance("POST", "/payments", genericPayment),
        409,
        "FINANCE_REFUND_PAYMENT_LOCKED",
      );

      const prepare = {
        requestId: randomUUID(),
        amountMicros: "238000000",
        reason: "Synthetic customer credit refund",
      };
      await denied(
        refundFinance("POST", refunds, {
          ...prepare,
          amountMicros: "238000001",
        }),
        422,
        "MONEY_PRECISION_INVALID",
      );
      await denied(
        refundFinance("POST", refunds, {
          ...prepare,
          amountMicros: "239000000",
        }),
        422,
        "PAYMENT_OVER_ALLOCATED",
      );
      expect(
        (await refundFinance("POST", refunds, prepare, "viewer")).statusCode,
      ).toBe(403);
      expect(
        (
          await refundFinance(
            "GET",
            refunds,
            undefined,
            "owner",
            fixture.otherProjectId,
          )
        ).statusCode,
      ).toBe(404);

      const preparations = [prepare, { ...prepare, requestId: randomUUID() }];
      const races = await Promise.all(
        preparations.map((body) => refundFinance("POST", refunds, body)),
      );
      expect(races.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      const accepted = races.findIndex(({ statusCode }) => statusCode === 200);
      const prepared = financeRefundActionReceipt.parse(
        races[accepted]!.json(),
      );
      expect(prepared).toMatchObject({ status: "prepared", paymentId: null });
      expect(
        await okay(refundFinance("POST", refunds, preparations[accepted]!)),
      ).toEqual(prepared);
      expect(await readRefunds(creditId)).toMatchObject({
        openMicros: "238000000",
        reservedMicros: "238000000",
        availableMicros: "0",
      });
      expect(await salesRefunds()).toMatchObject({
        refundableAmountMicros: "0",
        intents: [{ id: prepared.refundIntentId, status: "prepared" }],
      });

      const path = `${refunds}/${prepared.refundIntentId}`;
      const execution = {
        requestId: randomUUID(),
        confirmed: true,
        outcome: "executed",
        accountId,
        paidOn: today,
        externalReference: `BANK-REFUND-${randomUUID()}`,
      };
      await denied(
        refundFinance("POST", path + "/outcome", execution),
        409,
        "FINANCE_REFUND_STATE_CONFLICT",
      );
      const refundApproval = { requestId: randomUUID(), confirmed: true };
      expect(
        await okay(refundFinance("POST", path + "/approve", refundApproval)),
      ).toMatchObject({
        status: "approved",
        paymentId: null,
      });
      await denied(
        refundFinance("POST", path + "/outcome", {
          ...execution,
          paidOn: "2099-01-01",
        }),
        422,
        "FINANCE_REFUND_DATE_INVALID",
      );
      const unknown = {
        requestId: randomUUID(),
        confirmed: true,
        outcome: "unknown",
        evidenceReference: "BANK-QUERY-REFUND",
        reason: "Synthetic bank confirmation pending",
      };
      const reported = await okay(
        refundFinance("POST", path + "/outcome", unknown),
      );
      expect(reported).toMatchObject({ status: "unknown", paymentId: null });
      expect(
        await okay(refundFinance("POST", path + "/outcome", unknown)),
      ).toEqual(reported);
      expect(await salesRefunds()).toMatchObject({
        refundableAmountMicros: "0",
        intents: [{ status: "unknown" }],
      });
      await denied(
        refundFinance("POST", refunds, { ...prepare, requestId: randomUUID() }),
        409,
        "FINANCE_REFUND_IN_PROGRESS",
      );
      await denied(
        refundFinance("POST", "/payments", genericPayment),
        409,
        "FINANCE_REFUND_PAYMENT_LOCKED",
      );
      expect(
        await okay(refundFinance("GET", `/invoices/${creditId}`)),
      ).toMatchObject({
        openAmountMicros: "238000000",
        allocations: [],
      });

      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId: fixture.workspaceId,
          projectId: fixture.projectId,
          userId: fixture.people.editor!.id,
          moduleId: "sales",
          role: "none",
        },
      });
      let confirmed: ReturnType<typeof financeRefundActionReceipt.parse>;
      try {
        expect(
          (await call("GET", corrections, undefined, "editor")).statusCode,
        ).toBe(404);
        const duplicate = await Promise.all([
          refundFinance("POST", path + "/outcome", execution, "editor"),
          refundFinance("POST", path + "/outcome", execution, "editor"),
        ]);
        const responses = await Promise.all(duplicate.map(okay));
        expect(responses[0]).toEqual(responses[1]);
        confirmed = financeRefundActionReceipt.parse(responses[0]);
        expect(confirmed).toMatchObject({
          status: "executed",
          paymentId: expect.any(String),
        });
      } finally {
        await authDb.projectMemberModuleRole.deleteMany({
          where: {
            projectId: fixture.projectId,
            userId: fixture.people.editor!.id,
            moduleId: "sales",
          },
        });
      }
      const completed = await readRefunds(creditId);
      expect(completed).toMatchObject({
        openMicros: "0",
        reservedMicros: "0",
        availableMicros: "0",
        intents: [
          {
            status: "executed",
            paymentId: confirmed.paymentId,
            externalReference: execution.externalReference,
          },
        ],
      });
      expect(completed.intents[0]!.events.map(({ status }) => status)).toEqual([
        "prepared",
        "approved",
        "unknown",
        "executed",
      ]);
      expect(await salesRefunds()).toMatchObject({
        refundableAmountMicros: "0",
        intents: [
          {
            status: "executed",
            amountMicros: "238000000",
            settledAt: expect.any(String),
          },
        ],
      });
      expect(JSON.stringify(await salesRefunds())).not.toContain(
        execution.externalReference,
      );
      expect(
        await okay(refundFinance("GET", `/invoices/${creditId}`)),
      ).toMatchObject({
        openAmountMicros: "0",
        status: "paid",
        allocations: [
          { amountMicros: "238000000", paymentId: confirmed.paymentId },
        ],
      });
      expect(
        await okay(refundFinance("GET", `/invoices/${posted.invoiceId}`)),
      ).toMatchObject({
        openAmountMicros: "0",
        status: "paid",
        allocations: [
          { amountMicros: "238000000", paymentId: originalPayment.paymentId },
        ],
      });
      await denied(
        refundFinance("POST", `/payments/${confirmed.paymentId}/void`, {
          reason: "Synthetic prohibited void",
        }),
        409,
        "FINANCE_REFUND_PAYMENT_MANAGED",
      );
      const evidence = await fixture.run(async (tx) => ({
        payments: await tx.financePayment.count({
          where: { refundIntentId: prepared.refundIntentId },
        }),
        allocations: await tx.financePaymentAllocation.count({
          where: { invoiceId: creditId },
        }),
      }));
      expect(evidence).toEqual({ payments: 1, allocations: 1 });
    });

    it("AP08.29 releases a failed hold and prevents reuse of an already posted external reference", async () => {
      const credit = () =>
        fixture.run(async (tx, scope) => {
          const partner = await tx.crmCompany.findUniqueOrThrow({
            where: { id: fixture.companies.customerA!.id },
          });
          return createInvoice(tx, scope, {
            kind: "credit_note",
            direction: "receivable",
            counterpartyId: partner.counterpartyId!,
            issueDate: today,
            currency: "EUR",
            lines: [
              {
                description: "Synthetic standalone credit",
                amount: "200.00",
                tax: "38.00",
                categoryId: fixture.categoryId,
                allocation: [],
              },
            ],
          });
        });
      const previousCredit = await credit();
      const accountId = await refundBankAccount();
      const externalReference = `Synthetic-Statement-${randomUUID()}`;
      await okay(
        refundFinance("POST", "/payments", {
          direction: "outgoing",
          accountId,
          date: today,
          currency: "EUR",
          amountMicros: "238000000",
          reference: externalReference,
          allocations: [
            { invoiceId: previousCredit.invoiceId, amountMicros: "238000000" },
          ],
        }),
      );

      const current = await credit();
      const refunds = `/invoices/${current.invoiceId}/refunds`;
      const prepare = () => ({
        requestId: randomUUID(),
        amountMicros: "100000000",
        reason: "Synthetic partial refund",
      });
      const command = () => ({ requestId: randomUUID(), confirmed: true });
      const start = () => okay(refundFinance("POST", refunds, prepare()));
      const prepared = await start();
      const original = `${refunds}/${prepared.refundIntentId}`;
      await okay(refundFinance("POST", original + "/approve", command()));
      await okay(
        refundFinance("POST", original + "/outcome", {
          ...command(),
          outcome: "unknown",
          evidenceReference: "BANK-QUERY",
          reason: "Synthetic delayed outcome",
        }),
      );
      const detail = await okay(
        refundFinance("GET", `/invoices/${current.invoiceId}`),
      );
      await denied(
        refundFinance("POST", `/invoices/${current.invoiceId}/void`, {
          version: detail.version,
          reason: "Synthetic blocked attempt",
        }),
        409,
        "FINANCE_REFUND_PAYMENT_LOCKED",
      );
      expect(await readRefunds(current.invoiceId)).toMatchObject({
        openMicros: "238000000",
        reservedMicros: "100000000",
        availableMicros: "0",
      });

      const failed = {
        ...command(),
        outcome: "failed",
        evidenceReference: "BANK-REJECTED",
        reason: "Synthetic verified rejection and no outgoing funds",
      };
      const unsuccessful = await okay(
        refundFinance("POST", original + "/outcome", failed),
      );
      expect(unsuccessful).toMatchObject({ status: "failed", paymentId: null });
      expect(
        await okay(refundFinance("POST", original + "/outcome", failed)),
      ).toEqual(unsuccessful);
      expect(await readRefunds(current.invoiceId)).toMatchObject({
        openMicros: "238000000",
        reservedMicros: "0",
        availableMicros: "238000000",
      });

      const replacement = await start();
      expect(replacement.refundIntentId).not.toBe(prepared.refundIntentId);
      const next = `${refunds}/${replacement.refundIntentId}`;
      await okay(refundFinance("POST", next + "/approve", command()));
      const outcome = {
        ...command(),
        outcome: "executed",
        accountId,
        paidOn: today,
        externalReference: ` ${externalReference.toLowerCase()} `,
      };
      await denied(
        refundFinance("POST", next + "/outcome", outcome),
        409,
        "FINANCE_REFUND_REFERENCE_CONFLICT",
      );
      const settled = await okay(
        refundFinance("POST", next + "/outcome", {
          ...outcome,
          externalReference: `Synthetic-New-Statement-${randomUUID()}`,
        }),
      );
      expect(settled).toMatchObject({
        status: "executed",
        paymentId: expect.any(String),
      });
      expect(await readRefunds(current.invoiceId)).toMatchObject({
        openMicros: "138000000",
        reservedMicros: "0",
        availableMicros: "138000000",
      });
    });
  },
);
