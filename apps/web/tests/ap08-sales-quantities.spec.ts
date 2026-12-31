import { revealDraftBillingAddress, revealDraftPositions } from "./ap08-order-workspace-helpers";
import {
  chooseSalesCustomer,
  chooseSalesStockPosition,
} from "./ap08-search-helpers";
import { randomUUID } from "node:crypto";
import { mutate } from "./ap08-invoice-helpers";
import { revealDocumentActions } from "./ap08-header-helpers";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 Sales fixture");

function fixture() {
  const {
    positionProjectId: id,
    projectId,
    positions,
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    projectId: string;
    positions: { customerId: string; cartonItemId: string; issuerId: string };
  };
  return {
    root: `/p/${id}/sales`,
    api: `/api/projects/${id}`,
    foreignApi: `/api/projects/${projectId}`,
    ...positions,
  };
}

function postTo(page: Page, path: string, quantity?: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === "POST" &&
      (quantity === undefined ||
        response.request().postDataJSON().lines[0].quantity === quantity),
  );
}

async function body<T>(response: {
  status(): number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}) {
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as T;
}

test("previews exact base quantities in the Order draft and refuses a fraction of a stock unit", async ({
  page,
}) => {
  const { root, api, cartonItemId, customerId, foreignApi } = fixture();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto(`${root}/orders`);
  await page.getByRole("link", { name: "New order", exact: true }).click();
  const draft = page.getByTestId("sales-order-draft");
  await chooseSalesCustomer(
    draft.getByRole("combobox", { name: "Customer", exact: true }),
    customerId,
  );
  await revealDraftBillingAddress(draft);
  for (const [label, value] of [
    ["Street", "Exact Lane"],
    ["Postal code", "10115"],
    ["City", "Berlin"],
    ["Country code", "DE"],
  ]) {
    await draft.getByLabel(label!, { exact: true }).fill(value!);
  }
  await revealDraftPositions(page);
  await chooseSalesStockPosition(positionLine(draft), cartonItemId);
  await draft
    .getByRole("combobox", { name: "Sales unit", exact: true })
    .selectOption("carton");
  await draft.getByLabel("Net unit price", { exact: true }).fill("100.00");
  await openPositionDetails(positionLine(draft));
  const taxRate = draft.getByLabel("Tax rate (%)", { exact: true });
  await expect(taxRate).toHaveValue("19");
  await expect(taxRate).not.toBeEditable();
  const quantity = draft.getByLabel("Quantity", { exact: true });
  const badQuote = postTo(page, `${api}/finance/sales/line-totals`, "0.15");
  await quantity.fill("0.15");
  const rejected = await badQuote;
  expect(rejected.status()).toBe(422);
  expect(await rejected.json()).toMatchObject({
    error: { code: "NONREPRESENTABLE_INTEGER_BASE_QUANTITY" },
  });
  await expect(quantity).toHaveValue("0.15");

  await quantity.fill("1.5");
  await expect(draft.getByTestId("sales-total-net")).toHaveText("150.00 EUR");
  await expect(draft.getByTestId("sales-total-gross")).toHaveText("178.50 EUR");
  await expect(draft.getByTestId("sales-base-quantity")).toHaveText("15 piece");
  await expect(draft.getByTestId("sales-unit-factor")).toHaveText("10 / 1");
  const save = postTo(page, `${api}/finance/sales/order-drafts`);
  await draft.getByRole("button", { name: "Save draft", exact: true }).click();
  const saved = await body<SalesOrderDraftView>(await save);
  expect(saved.lines[0]).toMatchObject({
    quantity: "1.5",
    unitCode: "carton",
    unitSnapshot: {
      unitCode: "carton",
      baseUnitCode: "piece",
      numerator: "10",
      denominator: "1",
      baseQuantity: 15,
    },
  });
  const foreign = await page.request.post(
    `${foreignApi}/finance/sales/line-totals`,
    {
      headers: { origin: new URL(page.url()).origin },
      data: {
        orderId: saved.id,
        currency: "EUR",
        lines: [{ quantity: "1.5", unitNet: "100.00", taxBasisPoints: 1900 }],
      },
    },
  );
  expect(foreign.status()).toBe(404);
  await page.goto(`${root}/record?kind=order&id=${saved.id}&mode=review&resumeOrders=1`);
  const row = page.getByRole("row").filter({
    has: page.getByRole("cell", { name: "1.5 carton", exact: true }),
  });
  await expect(row.getByTestId("sales-base-quantity")).toHaveText("15 piece");
  await expect(row.getByTestId("sales-unit-factor")).toHaveText("10 / 1");
  await page.getByRole("link", { name: "Back to orders", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(saved.reference);
  await search.press("Enter");
  await page
    .getByTestId("sales-orders-table")
    .getByRole("button", { name: saved.draftReference, exact: true })
    .click();
  const quick = page.getByTestId("sales-order-quick");
  await expect(
    quick.getByRole("cell", { name: "1.5 carton", exact: true }),
  ).toBeVisible();
  await expect(quick.getByTestId("sales-base-quantity")).toHaveText("15 piece");
});

test("uses carton amounts in native Offer, Order, two deliveries and invoices", async ({
  page,
}) => {
  const { root, api, cartonItemId, issuerId, customerId } = fixture();
  const base = `${api}/finance/sales`;
  await signIn(page);
  async function cartonStock() {
    const stock = await body<{
      items: Array<{ id: string; onHand: number; reserved: number }>;
    }>(await page.request.get(`${api}/inventory/items`));
    const carton = stock.items.find(({ id }) => id === cartonItemId);
    if (!carton) throw new Error("Missing isolated carton fixture");
    return carton;
  }
  const startingStock = await cartonStock();
  await page.goto(`${root}?erpView=sales-operations`);
  await page.getByText("Create offer", { exact: true }).click();
  const offer = page.getByRole("form", { name: "offer", exact: true });
  await chooseSalesCustomer(
    offer.getByRole("combobox", { name: "Customer", exact: true }),
    customerId,
  );
  const recipient = `Synthetic AP08 Qty ${randomUUID().slice(0, 7)}`;
  await offer.getByLabel("Recipient name", { exact: true }).fill(recipient);
  await offer
    .getByLabel("Billing address", { exact: true })
    .fill("5 Quantity Alley, Berlin");
  await offer.getByLabel("Country code", { exact: true }).fill("DE");
  await offer
    .getByRole("combobox", { name: "Fulfilment method", exact: true })
    .selectOption("delivery");
  await offer.getByLabel("Destination country (ISO code)", { exact: true }).fill("DE");
  await chooseSalesStockPosition(positionLine(offer), cartonItemId);
  await offer
    .getByRole("combobox", { name: "Sales unit", exact: true })
    .selectOption("carton");
  await offer.getByLabel("Quantity", { exact: true }).fill("1.5");
  await offer.getByLabel("Net unit price", { exact: true }).fill("100.00");
  await openPositionDetails(positionLine(offer));
  await expect(offer.getByLabel("Tax rate (%)", { exact: true })).toHaveValue("19");
  await expect(offer.getByTestId("sales-total-net")).toHaveText("150.00 EUR");
  const writing = postTo(page, `${base}/offers`);
  await offer.getByRole("button", { name: "Save offer", exact: true }).click();
  const quoted = await body<{ id: string; snapshot: { lines: unknown[] } }>(
    await writing,
  );
  expect(quoted.snapshot.lines[0]).toMatchObject({
    quantity: "1.5",
    unitNet: "100.00",
    unitSnapshot: {
      unitCode: "carton",
      numerator: "10",
      denominator: "1",
      baseQuantity: 15,
    },
  });
  await page.goto(`${root}/record?kind=offer&id=${quoted.id}`);
  const offerRecord = page.getByTestId("sales-offer-detail");
  async function confirmAction(label: string, operation: string) {
    await revealDocumentActions(offerRecord, label);
    await offerRecord.getByRole("button", { name: label, exact: true }).click();
    const response = postTo(page, `${base}/offers/${quoted.id}/${operation}`);
    await page.getByRole("dialog", { name: label, exact: true })
      .getByRole("button", { name: "Confirm", exact: true }).click();
    return response;
  }
  await body(await confirmAction("Release offer", "release"));
  await body(await confirmAction("Record acceptance", "accept"));
  const order = await body<{ id: string; lines: [{ id: string }] }>(
    await confirmAction("Create order", "order"),
  );
  expect(order.lines[0]).toMatchObject({
    quantity: "1.5",
    unitNet: "100.00",
    unitSnapshot: { unitCode: "carton", baseQuantity: 15 },
  });
  const orderPath = `${base}/orders/${order.id}`;
  const lineId = order.lines[0].id;
  await body(await mutate(page, orderPath + "/reserve", {
    externalKey: randomUUID(),
    lines: [{ lineId, quantity: "1.5" }],
  }));

  for (const row of [
    { quantity: "0.5", baseQuantity: 5, net: "50.00", gross: "59.50" },
    { quantity: "1", baseQuantity: 10, net: "100.00", gross: "119.00" },
  ]) {
    const delivery = await body<{ id: string }>(await mutate(page, orderPath + "/deliver", {
      externalKey: randomUUID(),
      deliveredOn: "2026-12-11",
      lines: [{ lineId, quantity: row.quantity }],
    }));
    await page.goto(`${root}/record?kind=delivery&id=${delivery.id}`);
    await expect(page.getByTestId("sales-document-header")).toContainText(row.net);
    const draft = await body<{ id: string; version: number }>(await mutate(
      page, `${base}/invoice-drafts`, {
        requestId: randomUUID(),
        deliveryId: delivery.id,
        currency: "EUR",
        lines: [{ lineId, quantity: row.quantity }],
      },
    ));
    const draftPath = `${base}/invoice-drafts/${draft.id}`;
    const issue = {
      expectedVersion: draft.version,
      issuerReleaseId: issuerId,
      issueDate: "2026-12-12",
      dueDate: "2027-01-11",
    };
    const { approvalHash } = await body<{ approvalHash: string }>(
      await mutate(page, draftPath + "/issue-preview", issue),
    );
    const invoice = await body<{ id: string }>(await mutate(
      page, draftPath + "/issue", {
        ...issue,
        requestId: randomUUID(),
        confirmed: true,
        approvalHash,
      },
    ));
    const { snapshot } = await body<{ snapshot: unknown }>(
      await page.request.get(`${base}/invoices/${invoice.id}`),
    );
    expect(snapshot).toMatchObject({
      total: row.gross,
      lines: [{
        amount: row.net,
        unitSnapshot: { unitCode: "carton", baseQuantity: row.baseQuantity },
      }],
    });
    const pdf = await page.request.get(`${base}/invoices/${invoice.id}/pdf`);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toContain("application/pdf");
    await page.goto(`${root}/record?kind=invoice&id=${invoice.id}`);
    await expect(page.getByTestId("sales-document-header")).toContainText(row.gross);
  }
  const last = await body<{ lines: unknown[] }>(
    await page.request.get(`${base}/orders/${order.id}`),
  );
  expect(last.lines[0]).toMatchObject({
    quantity: "1.5",
    delivered: "1.5",
    outstanding: 0,
    reserved: 0,
  });
  expect(await cartonStock()).toMatchObject({
    onHand: startingStock.onHand - 15,
    reserved: startingStock.reserved,
  });
});
