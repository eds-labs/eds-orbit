import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import type {
  SalesInvoiceIssuePreview,
  SalesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue";
import { expect, type Page } from "./fixtures";
import { SEED } from "./settings-center-helpers";

export const salesEmailCapturePath = join(dirname(SEED), "email-capture.jsonl");

export function fixture() {
  const {
    positionProjectId: id,
    positions: { customerId, issuerId },
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    positions: { customerId: string; issuerId: string };
  };
  return {
    api: `/api/projects/${id}/finance/sales`,
    sales: `/p/${id}/sales`,
    customerId,
    issuerId,
  };
}

export async function body<T>(response: {
  status(): number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}) {
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as T;
}

export function mutate(
  page: Page,
  path: string,
  data: object,
  method: "POST" | "PUT" = "POST",
) {
  return page.request.fetch(path, {
    method,
    headers: { origin: new URL(page.url()).origin },
    data,
  });
}

export async function createDelivery(page: Page, quantity = 6) {
  const { deliveries, ...source } = await createDeliveries(page, [quantity]);
  return { ...source, delivery: deliveries[0]! };
}

export async function createDeliveries(
  page: Page,
  quantities: readonly number[],
  options: { currency?: "EUR" | "USD"; unitNet?: string } = {},
) {
  const quantity = quantities.reduce((total, batch) => total + batch, 0);
  const { api, customerId } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const article = "Invoice draft position " + randomUUID().slice(0, 8);
  const { id: itemId } = await body<{ id: string }>(
    await mutate(page, `${projectApi}/inventory/items`, {
      sku: randomUUID(),
      variant: article,
      unit: "piece",
      location: "AP08 Invoice Store",
    }),
  );
  await body(
    await mutate(page, `${projectApi}/inventory/items/${itemId}/movements`, {
      externalKey: randomUUID(),
      kind: "receipt",
      delta: quantity,
      reason: "Synthetic sale stock",
    }),
  );
  const draft = await body<{ id: string; version: number }>(
    await mutate(page, `${api}/order-drafts`, {
      id: randomUUID(),
      customerId,
      currency: options.currency ?? "EUR",
      address: {
        street: "18 Draft Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description: article,
          itemId,
          unit: "piece",
          quantity,
          unitNet: options.unitNet ?? "30.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  const orderPath = `${api}/orders/${draft.id}`;
  const { approvalHash } = await body<{ approvalHash: string }>(
    await page.request.get(`${orderPath}/release-preview`),
  );
  const order = await body<{
    id: string;
    externalKey: string;
    lines: [{ id: string }];
  }>(
    await mutate(page, `${orderPath}/release`, {
      expectedVersion: draft.version,
      approvalHash,
      confirmed: true,
    }),
  );
  const lineId = order.lines[0].id;
  const lines = [{ lineId, quantity }];
  await body(
    await mutate(page, `${orderPath}/reserve`, {
      externalKey: randomUUID(),
      lines,
    }),
  );
  const deliveries = [];
  for (const [index, batch] of quantities.entries()) {
    deliveries.push(
      await body<{ id: string; externalKey: string }>(
        await mutate(page, `${orderPath}/deliver`, {
          externalKey: randomUUID(),
          deliveredOn:
            index === 0 && quantities.length > 1 ? "2026-12-10" : "2026-12-11",
          lines: [{ lineId, quantity: batch }],
        }),
      ),
    );
  }
  return { deliveries, article, itemId, lineId, order };
}

export function responseFor(page: Page, path: string, method: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === method,
  );
}

export async function createPaidIssuedInvoice(
  page: Page,
  amountMicros: string,
  date: string,
) {
  const { api, issuerId } = fixture();
  const finance = api.replace(/\/sales$/u, "");
  await body(await mutate(page, finance + "/setup", {}));
  await body(
    await mutate(page, finance + "/fx-rates", {
      date,
      currency: "USD",
      perEur: "1.100000",
    }),
  );
  const categories = await body<{
    items: { id: string; kind: string; name: string }[];
  }>(await page.request.get(finance + "/categories"));
  const revenue = categories.items.find(
    ({ kind, name }) => kind === "income" && name === "Revenue",
  )!;
  const { deliveries, lineId, article } = await createDeliveries(page, [5], {
    unitNet: "200.00",
  });
  const draft = await body<SalesInvoiceDraft>(
    await mutate(page, api + "/invoice-drafts", {
      deliveryId: deliveries[0]!.id,
      currency: "EUR",
      requestId: randomUUID(),
      lines: [{ lineId, quantity: 5 }],
    }),
  );
  const draftPath = `${api}/invoice-drafts/${draft.id}`;
  const input = {
    expectedVersion: draft.version,
    issuerReleaseId: issuerId,
    issueDate: date,
    dueDate: "2027-01-11",
  };
  const reviewed = await body<SalesInvoiceIssuePreview>(
    await mutate(page, draftPath + "/issue-preview", input),
  );
  expect(reviewed.totals.gross).toBe("1190.00");
  const invoice = await body<SalesInvoiceIssueReceipt>(
    await mutate(page, draftPath + "/issue", {
      ...input,
      confirmed: true,
      requestId: randomUUID(),
      approvalHash: reviewed.approvalHash,
    }),
  );
  const record = await body<{ invoiceFinanceCategoryNeeds: { id: string }[] }>(
    await page.request.get(`${api}/records/invoice/${invoice.id}`),
  );
  const { invoiceId } = await body<{ invoiceId: string }>(
    await mutate(page, `${api}/invoices/${invoice.id}/accounting`, {
      categories: Object.fromEntries(
        record.invoiceFinanceCategoryNeeds.map(({ id }) => [id, revenue.id]),
      ),
    }),
  );
  const { items: accounts } = await body<{
    items: { id: string; code: string }[];
  }>(await page.request.get(finance + "/accounts"));
  const accountId = accounts.find(({ code }) => code === "1000")!.id;
  const { paymentId } = await body<{ paymentId: string }>(
    await mutate(page, finance + "/payments", {
      direction: "incoming",
      accountId,
      date,
      currency: "EUR",
      amountMicros,
      allocations: [{ invoiceId, amountMicros }],
    }),
  );
  return {
    finance,
    invoice,
    invoiceId,
    article,
    accountId,
    paymentId,
    path: `${api}/invoices/${invoice.id}/corrections`,
    pdf: `${api}/invoices/${invoice.id}/pdf`,
  };
}
