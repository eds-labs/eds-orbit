import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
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

    async function delivered(quantity = 6, termId?: string) {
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
    ) {
      return salesInvoiceDraftView.parse(
        await okay(
          call("POST", "/invoice-drafts", {
            deliveryId: source.deliveryId,
            requestId: randomUUID(),
            currency: "EUR",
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
  },
);
