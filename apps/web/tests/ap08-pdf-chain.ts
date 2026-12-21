import { randomUUID } from "node:crypto";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import type { SalesInvoiceIssuePreview, SalesInvoiceIssueReceipt } from "../../../packages/schemas/src/sales-invoice-issue";
import type { SalesOrderConfirmation } from "../../../packages/schemas/src/sales-order-confirmation";
import { body, fixture, mutate } from "./ap08-invoice-helpers";
import type { Page } from "./fixtures";

const customer = "Käufer Müller & Söhne";
export const lineLabel = "Prüfposition – Qualitätsprüfung";

export async function createPdfChain(page: Page, lineCount = 34) {
  const { api, customerId, issuerId } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const { id: itemId } = await body<{ id: string }>(
    await mutate(page, projectApi + "/inventory/items", {
      sku: randomUUID(),
      variant: lineLabel,
      unit: "piece",
      location: "AP08 PDF evidence",
    }),
  );
  await body(await mutate(page, `${projectApi}/inventory/items/${itemId}/movements`, {
    externalKey: randomUUID(),
    kind: "receipt",
    delta: lineCount,
    reason: "Synthetic multipage PDF evidence",
  }));

  const offer = await body<{ id: string }>(await mutate(page, api + "/offers", {
    customerId,
    externalKey: "PDF-" + randomUUID().slice(0, 12),
    lifecycle: "draft",
    revision: 1,
    snapshot: {
      recipient: {
        name: customer,
        address: "Musterstraße 8, 10115 Berlin",
        country: "DE",
      },
      businessType: "B2B",
      currency: "EUR",
      contentLanguage: "en",
      lines: Array.from({ length: lineCount }, () => ({
        id: randomUUID(),
        description: lineLabel,
        itemId,
        quantity: 1,
        unitNet: "30.00",
        taxBasisPoints: 1900,
        unit: "piece",
      })),
    },
  }));
  const offerPath = `${api}/offers/${offer.id}`;
  for (const action of ["release", "accept"])
    await body(await mutate(page, offerPath + "/" + action, { confirmed: true }));
  const order = await body<{ id: string; orderRevision: number; lines: { id: string }[] }>(
    await mutate(page, offerPath + "/order", {}),
  );
  const { orderRevision } = await body<{ orderRevision: number }>(
    await page.request.get(`${api}/orders/${order.id}`),
  );
  const confirmation = await body<SalesOrderConfirmation>(
    await mutate(page, `${api}/orders/${order.id}/confirmations`, {
      expectedRevision: orderRevision,
      issuerReleaseId: issuerId,
      confirmed: true,
    }),
  );
  const lines = order.lines.map(({ id }) => ({ lineId: id, quantity: 1 }));
  await body(await mutate(page, `${api}/orders/${order.id}/reserve`, {
    externalKey: randomUUID(),
    lines,
  }));
  const delivery = await body<{ id: string }>(
    await mutate(page, `${api}/orders/${order.id}/deliver`, {
      externalKey: randomUUID(),
      deliveredOn: "2026-12-11",
      lines,
    }),
  );
  const draft = await body<SalesInvoiceDraft>(
    await mutate(page, api + "/invoice-drafts", {
      requestId: randomUUID(),
      deliveryId: delivery.id,
      currency: "EUR",
      lines,
    }),
  );
  const input = {
    expectedVersion: draft.version,
    issuerReleaseId: issuerId,
    issueDate: "2026-12-12",
    dueDate: "2027-01-11",
  };
  const draftPath = `${api}/invoice-drafts/${draft.id}`;
  const reviewed = await body<SalesInvoiceIssuePreview>(
    await mutate(page, draftPath + "/issue-preview", input),
  );
  const invoice = await body<SalesInvoiceIssueReceipt>(
    await mutate(page, draftPath + "/issue", {
      ...input,
      requestId: randomUUID(),
      confirmed: true,
      approvalHash: reviewed.approvalHash,
    }),
  );
  return { offer, confirmation, delivery, invoice };
}
