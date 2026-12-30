import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import {
  salesInvoiceDraftGroupView,
  salesInvoiceDraftPreviewView,
  salesInvoiceDraftView,
  type SalesInvoiceDraftProposal,
} from "../../../packages/schemas/src/sales-invoice-draft.ts";
import {
  salesInvoiceIssuePreview,
  salesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue.ts";
import { salesInvoiceListView } from "../../../packages/schemas/src/sales-invoice-list.ts";
import { paymentCalendarDeadline } from "../src/modules/finance/contract.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import { issueOrderConfirmation } from "../src/modules/sales/order-confirmations.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
  deliver,
  releaseIssuer,
  reserve,
} from "../src/modules/sales/service.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { ownedCommerceInvoices } from "../src/modules/commerce/lifecycle-context.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

type Fixture = Awaited<ReturnType<typeof shippingFixture>>;
type Actor = "owner" | "viewer";
const date = new Date();
const today = date.toISOString().slice(0, 10);
date.setUTCDate(date.getUTCDate() - 1);
const yesterday = date.toISOString().slice(0, 10);
const draftPath = (draftId: string) => `/invoice-drafts/${draftId}`;

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.20 consolidated invoices from compatible delivered sources",
  () => {
    let own: Fixture;
    let foreign: Fixture;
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
      own = await shippingFixture();
      foreign = await shippingFixture();
      issuerReleaseId = await approvedIssuer(
        "Synthetic consolidated issuer",
        0,
      );
      for (const [index, actor] of (["owner", "viewer"] as const).entries()) {
        const { email, password } = own.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${220 + index}`,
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
      for (const fixture of [own, foreign].filter(Boolean)) {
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
      projectId = own.projectId,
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

    async function approvedIssuer(legalName: string, version: number) {
      return own.run(async (tx, s) => {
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

    async function order(
      amounts: number[],
      options: {
        address?: string;
        currency?: "EUR" | "USD";
        deliveryTerms?: string;
        issuer?: string;
        fixture?: Fixture;
      } = {},
    ) {
      const fixture = options.fixture ?? own;
      const template = fixture.offerInput;
      return fixture.run(async (tx, s) => {
        const item = await createStockItem(tx, s, {
          sku: randomUUID(),
          variant: "Synthetic grouped invoice article",
          unit: "piece",
          location: "AP08.20",
        });
        const quantity = amounts.reduce((sum, amount) => sum + amount, 0);
        await moveStock(tx, s, item.id, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: quantity,
          reason: "Synthetic AP08.20 receipt",
        });
        const offer = await createOffer(tx, s, {
          ...template,
          externalKey: randomUUID(),
          ...(options.deliveryTerms && {
            deliverySelection: { deliveryTerms: options.deliveryTerms },
          }),
          snapshot: {
            ...template.snapshot,
            currency: options.currency ?? "EUR",
            recipient: {
              ...template.snapshot.recipient,
              address: options.address ?? "1 Test Street",
            },
            destination: { kind: "delivery", country: "DE" },
            lines: [
              { ...template.snapshot.lines[0]!, itemId: item.id, quantity },
            ],
          },
        });
        await acceptOffer(tx, s, offer.id);
        const sold = await createOrder(tx, s, offer.id);
        if (options.issuer) {
          await issueOrderConfirmation(tx, s, sold.id, {
            expectedRevision: sold.orderRevision,
            issuerReleaseId: options.issuer,
            confirmed: true,
          });
        }
        const lineId = sold.lines[0]!.id;
        await reserve(tx, s, sold.id, {
          externalKey: randomUUID(),
          lines: [{ lineId, quantity }],
        });
        const deliveries = [];
        for (const [index, quantity] of amounts.entries()) {
          const delivery = await deliver(tx, s, sold.id, {
            externalKey: `Synthetic-AP20-${randomUUID()}`,
            deliveredOn: index === amounts.length - 1 ? today : yesterday,
            lines: [{ lineId, quantity }],
          });
          deliveries.push({ ...delivery, lineId, quantity });
        }
        return { orderId: sold.id, reference: sold.externalKey, deliveries };
      });
    }

    type Delivery = Awaited<ReturnType<typeof order>>["deliveries"][number];

    function proposal(deliveries: Delivery[]): SalesInvoiceDraftProposal {
      return {
        currency: "EUR",
        ...(deliveries.length > 1 && {
          deliveryIds: deliveries.map(({ id }) => id),
        }),
        lines: deliveries.map(({ id, lineId, quantity }) => ({
          lineId,
          quantity,
          ...(deliveries.length > 1 && { deliveryId: id }),
        })),
      };
    }

    function groupPath(deliveries: Delivery[]) {
      const deliveryIds = deliveries.map(({ id }) => id).join(",");
      return `/invoice-drafts/group-context?deliveryIds=${deliveryIds}`;
    }

    async function groups(deliveries: Delivery[]) {
      return salesInvoiceDraftGroupView.parse(
        await okay(call("GET", groupPath(deliveries))),
      );
    }

    async function draft(deliveries: Delivery[], requestId = randomUUID()) {
      return salesInvoiceDraftView.parse(
        await okay(
          call("POST", "/invoice-drafts", {
            deliveryId: deliveries[0]!.id,
            requestId,
            ...proposal(deliveries),
          }),
        ),
      );
    }

    async function approval(draft: { id: string; version: number }) {
      const input = {
        issuerReleaseId,
        expectedVersion: draft.version,
        issueDate: today,
        dueDate: paymentCalendarDeadline(today, 30),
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
      return own.run(async (tx) => ({
        drafts: await tx.salesInvoiceDraft.count(),
        invoices: await tx.financeIssuedInvoice.count(),
        allocations: await tx.salesInvoiceAllocation.count(),
        handoffs: await tx.financeDocumentHandoff.count(),
        stockMoves: await tx.financeStockMovement.count(),
      }));
    }

    it("issues 6 + 4 units from two deliveries on one order as distinct traced positions", async () => {
      const sold = await order([6, 4], { issuer: issuerReleaseId });
      const deliveries = sold.deliveries;
      const expectedIds = deliveries.map(({ id }) => id);
      const selection = proposal(deliveries);
      const latest = paymentCalendarDeadline(today, 30);

      const group = await groups(deliveries);
      expect(group.unavailable).toHaveLength(0);
      expect(group.groups).toHaveLength(1);
      expect(group.groups[0]!.deliveryIds).toEqual([...expectedIds].sort());
      expect(group.groups[0]!.context.lines).toEqual(
        expect.arrayContaining(
          deliveries.map((delivery) =>
            expect.objectContaining({
              deliveryId: delivery.id,
              lineId: delivery.lineId,
              available: delivery.quantity,
              orderId: sold.orderId,
            }),
          ),
        ),
      );
      const preview = salesInvoiceDraftPreviewView.parse(
        await okay(
          call(
            "POST",
            `/deliveries/${deliveries[0]!.id}/invoice-draft-preview`,
            selection,
          ),
        ),
      );
      expect(preview.totals).toEqual({
        net: "200.00",
        tax: "38.00",
        gross: "238.00",
      });
      expect(preview.lines.map(({ quantity }) => quantity)).toEqual([6, 4]);
      const requestId = randomUUID();
      const saved = await draft(deliveries, requestId);
      expect(
        await okay(
          call("POST", "/invoice-drafts", {
            deliveryId: deliveries[0]!.id,
            requestId,
            ...selection,
            deliveryIds: [...expectedIds].reverse(),
            lines: [...selection.lines].reverse(),
          }),
        ),
      ).toEqual(saved);
      expect(
        saved.deliverySources?.map(({ deliveryId }) => deliveryId),
      ).toEqual(expectedIds);
      const draftRegister = salesInvoiceListView.parse(
        await okay(
          call(
            "GET",
            `/invoices?q=${encodeURIComponent(deliveries[1]!.externalKey)}&documentStatus=draft`,
          ),
        ),
      );
      expect(draftRegister.items).toMatchObject([
        {
          id: saved.id,
          deliveryReferences: deliveries
            .map(({ externalKey }) => externalKey)
            .sort(),
        },
      ]);
      const exactDraftRegister = salesInvoiceListView.parse(
        await okay(call("GET", `/invoices?deliveryId=${deliveries[1]!.id}&documentStatus=draft`)),
      );
      expect(exactDraftRegister.items).toEqual(draftRegister.items);
      const unrelatedDelivery = salesInvoiceListView.parse(
        await okay(call("GET", `/invoices?deliveryId=${randomUUID()}`)),
      );
      expect(unrelatedDelivery.total).toBe(0);
      const otherIssuer = await approvedIssuer("Synthetic alternate issuer", 1);
      const options = await okay(
        call("GET", draftPath(saved.id) + "/issue-options"),
      );
      expect(options.issuers).toMatchObject([{ id: issuerReleaseId }]);
      const { preview: approved, booking } = await approval(saved);
      expect(
        approved.deliverySources?.map(({ deliveryId }) => deliveryId),
      ).toEqual(expectedIds);
      await denied(
        call("POST", draftPath(saved.id) + "/issue-preview", {
          issuerReleaseId: otherIssuer,
          expectedVersion: saved.version,
          issueDate: today,
          dueDate: latest,
        }),
        409,
        "SALES_INVOICE_ISSUE_ISSUER_UNAVAILABLE",
      );
      await denied(
        call("POST", draftPath(saved.id) + "/issue-preview", {
          issuerReleaseId,
          expectedVersion: saved.version,
          issueDate: yesterday,
          dueDate: latest,
        }),
        422,
        "SALES_INVOICE_ISSUE_DATE_BEFORE_DELIVERY",
      );

      const issued = salesInvoiceIssueReceipt.parse(
        await okay(call("POST", draftPath(saved.id) + "/issue", booking)),
      );
      const record = await okay(call("GET", `/records/invoice/${issued.id}`));
      expect(record.invoiceSourceState).toBe("verified");
      expect(record.invoiceDeliverySources).toEqual(
        expect.arrayContaining(
          expectedIds.map((deliveryId) =>
            expect.objectContaining({ deliveryId }),
          ),
        ),
      );
      const positionIds = new Set(
        record.invoiceAllocations.map(
          (position: { invoiceLineId: string }) => position.invoiceLineId,
        ),
      );
      expect(positionIds.size).toBe(2);

      for (const delivery of deliveries) {
        const reference = encodeURIComponent(delivery.externalKey);
        for (const status of ["issued", "draft"]) {
          const list = salesInvoiceListView.parse(
            await okay(
              call("GET", `/invoices?q=${reference}&documentStatus=${status}`),
            ),
          );
          const byId = salesInvoiceListView.parse(
            await okay(call("GET", `/invoices?deliveryId=${delivery.id}&documentStatus=${status}`)),
          );
          expect(byId.items).toEqual(list.items);
          if (status === "issued")
            expect(list.items).toMatchObject([
              { id: issued.id, sourceStatus: "verified" },
            ]);
          else expect(list.items).toHaveLength(0);
        }
      }
      const pdf = await call("GET", `/invoices/${issued.id}/pdf`);
      expect(pdf.statusCode, pdf.body).toBe(200);
      for (const { externalKey } of deliveries)
        expect(pdf.rawPayload.toString("latin1")).toContain(
          externalKey.slice(0, 30),
        );
      expect(createHash("sha256").update(pdf.rawPayload).digest("hex")).toBe(
        issued.sha256,
      );
      const posted = await okay(
        call("POST", `/invoices/${issued.id}/accounting`, {}),
      );
      expect(posted.accountingStatus).toBe("posted");
      const replay = await okay(
        call("POST", `/invoices/${issued.id}/accounting`, {}),
      );
      expect(replay.invoiceId).toBe(posted.invoiceId);
      expect(
        (await call("GET", `/invoices/${issued.id}/pdf`)).rawPayload,
      ).toEqual(pdf.rawPayload);
      await own.run(async (tx) => {
        const invoice = await tx.financeIssuedInvoice.findUniqueOrThrow({
          where: { id: issued.id },
        });
        expect(invoice).toMatchObject({
          deliveryId: null,
          snapshot: { deliveredOn: today },
        });
        const allocations = await tx.salesInvoiceAllocation.findMany({
          where: { invoiceId: issued.id },
        });
        expect(
          allocations.map((line) => ({
            ...line,
            quantity: Number(line.quantity),
          })),
        ).toEqual(
          expect.arrayContaining(
            deliveries.map((delivery) =>
              expect.objectContaining({
                orderId: sold.orderId,
                orderLineId: delivery.lineId,
                quantity: delivery.quantity,
                deliveryId: delivery.id,
              }),
            ),
          ),
        );
        const financial = await tx.financeInvoice.findUniqueOrThrow({
          where: { id: posted.invoiceId },
        });
        expect(financial.totalMicros).toBe(238_000_000n);
        expect(
          await tx.financeDocumentHandoff.count({
            where: { sourceDocumentId: issued.id },
          }),
        ).toBe(1);
      });
      await own.run(async (tx, scope) => {
        expect(await ownedCommerceInvoices(tx, scope, sold.orderId)).toMatchObject([
          { id: issued.id, invoiceId: posted.invoiceId, deliveryId: null },
        ]);
      });
      await foreign.run(async (tx, scope) => {
        expect(await ownedCommerceInvoices(tx, scope, sold.orderId)).toEqual([]);
      });
      const billed = await groups(deliveries);
      expect(billed.unavailable).toEqual(
        [...expectedIds]
          .sort()
          .map((deliveryId) => ({ deliveryId, reason: "fully_invoiced" })),
      );
      expect(
        billed.groups[0]!.context.lines.every(
          ({ available }) => available === 0,
        ),
      ).toBe(true);
    });

    it("keeps compatible orders distinct, consumes only the remaining partial balance, and rolls back a competing group", async () => {
      const firstOrder = await order([6]);
      const secondOrder = await order([4]);
      const first = firstOrder.deliveries[0]!;
      const second = secondOrder.deliveries[0]!;
      const prefix = await draft([{ ...first, quantity: 2 }]);
      const single = await approval(prefix);
      await okay(call("POST", draftPath(prefix.id) + "/issue", single.booking));

      const combined = [first, second];
      const result = await groups(combined);
      expect(result.groups).toHaveLength(1);
      expect(result.groups[0]!.context.lines).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            deliveryId: first.id,
            invoiced: 2,
            available: 4,
          }),
          expect.objectContaining({
            deliveryId: second.id,
            invoiced: 0,
            available: 4,
          }),
        ]),
      );
      const state = await effects();
      await denied(
        call("POST", "/invoice-drafts", {
          deliveryId: first.id,
          requestId: randomUUID(),
          ...proposal(combined),
        }),
        409,
        "SALES_INVOICE_DRAFT_QUANTITY_UNAVAILABLE",
      );
      expect(await effects()).toEqual(state);

      const remainder = [{ ...first, quantity: 4 }, second];
      const [left, right] = await Promise.all([
        draft(remainder),
        draft(remainder),
      ]);
      const inputs = await Promise.all([approval(left), approval(right)]);
      const before = await effects();
      const responses = await Promise.all(
        [left, right].map(({ id }, index) =>
          call("POST", draftPath(id) + "/issue", inputs[index]!.booking),
        ),
      );
      expect(
        responses.map(({ statusCode }) => statusCode).sort(),
        responses.map(({ body }) => body).join("\n"),
      ).toEqual([200, 409]);
      const failed = responses.find(({ statusCode }) => statusCode === 409)!;
      expect(failed.json()).toMatchObject({
        error: { code: "SALES_INVOICE_ISSUE_SOURCE_CHANGED" },
      });
      const winning = responses.findIndex(
        ({ statusCode }) => statusCode === 200,
      );
      const receipt = salesInvoiceIssueReceipt.parse(
        responses[winning]!.json(),
      );
      expect(
        await okay(
          call(
            "POST",
            draftPath([left, right][winning]!.id) + "/issue",
            inputs[winning]!.booking,
          ),
        ),
      ).toEqual(receipt);
      expect(await effects()).toEqual({
        ...before,
        invoices: before.invoices + 1,
        allocations: before.allocations + 2,
      });
      const detail = await okay(call("GET", `/records/invoice/${receipt.id}`));
      expect(detail.invoiceAllocations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            orderId: firstOrder.orderId,
            deliveryId: first.id,
            quantity: 4,
          }),
          expect.objectContaining({
            orderId: secondOrder.orderId,
            deliveryId: second.id,
            quantity: 4,
          }),
        ]),
      );
      await own.run(async (tx, scope) => {
        for (const orderId of [firstOrder.orderId, secondOrder.orderId]) {
          const owned = await ownedCommerceInvoices(tx, scope, orderId);
          expect(owned.map(row => row.id)).not.toContain(receipt.id);
        }
      });
    });

    it("explains incompatible groups and restricts anchored writes to scoped compatible deliveries", async () => {
      const compatible = (await order([2])).deliveries[0]!;
      const incompatible = (
        await order([2], {
          address: "9 Different Street",
          currency: "USD",
          deliveryTerms: "Synthetically different delivery terms",
        })
      ).deliveries[0]!;
      const hidden = (await order([2], { fixture: foreign })).deliveries[0]!;
      const reading = await groups([compatible, incompatible, hidden]);
      expect(reading.groups).toHaveLength(2);
      expect(reading.groups.flatMap(({ reasons }) => reasons)).toEqual(
        expect.arrayContaining(["address", "currency", "deliveryTerms"]),
      );
      expect(reading.unavailable).toEqual([
        { deliveryId: hidden.id, reason: "unavailable" },
      ]);
      expect(JSON.stringify(reading)).not.toContain(hidden.externalKey);

      await denied(
        call("GET", groupPath([compatible, incompatible]), undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      const before = await effects();
      const payload = (other: Delivery) => ({
        deliveryId: compatible.id,
        requestId: randomUUID(),
        ...proposal([compatible, other]),
      });
      await denied(
        call("POST", "/invoice-drafts", payload(incompatible)),
        409,
        "SALES_INVOICE_DRAFT_GROUP_INCOMPATIBLE",
      );
      await denied(
        call("POST", "/invoice-drafts", payload(hidden)),
        404,
        "NOT_FOUND",
      );
      await denied(
        call("POST", "/invoice-drafts", payload(incompatible), "viewer"),
        403,
        "FORBIDDEN",
      );
      expect(await effects()).toEqual(before);
      const editorPreview = await groups([compatible, incompatible]);
      expect(editorPreview.groups).toHaveLength(2);
    });

    it("keeps a group draft pinned to its chosen sources and refuses stale approval of any changed source", async () => {
      const [first, second, unrelated] = (await order([3, 3, 3])).deliveries;
      const saved = await draft([first!, second!]);
      const path = draftPath(saved.id);
      const attempted = proposal([first!, unrelated!]);
      await denied(
        call("PATCH", path, { ...attempted, expectedVersion: saved.version }),
        422,
        "SALES_INVOICE_DRAFT_GROUP_SELECTION_REQUIRED",
      );
      const changed = salesInvoiceDraftView.parse(
        await okay(
          call("PATCH", path, {
            expectedVersion: saved.version,
            currency: "EUR",
            lines: [
              { deliveryId: first!.id, lineId: first!.lineId, quantity: 2 },
              { deliveryId: second!.id, lineId: second!.lineId, quantity: 2 },
            ],
          }),
        ),
      );
      expect(changed.version).toBe(saved.version + 1);
      const grouped = await approval(changed);
      const competing = await draft([{ ...second!, quantity: 1 }]);
      const separate = await approval(competing);
      await okay(
        call("POST", draftPath(competing.id) + "/issue", separate.booking),
      );
      const before = await effects();
      await denied(
        call("POST", path + "/issue", grouped.booking),
        409,
        "SALES_INVOICE_ISSUE_APPROVAL_CONFLICT",
      );
      expect(await effects()).toEqual(before);
      const fresh = await approval(changed);
      expect(fresh.preview.approvalHash).not.toBe(grouped.preview.approvalHash);
      await okay(call("POST", path + "/issue", fresh.booking));
    });
  },
);
