import { revealDraftBillingAddress, revealDraftPositions } from "./ap08-order-workspace-helpers";
import {
  chooseSalesCustomer,
  chooseSalesStockPosition,
} from "./ap08-search-helpers";
import { randomUUID } from "node:crypto";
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
  await draft.getByLabel("Tax rate (%)", { exact: true }).fill("19");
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
  await chooseSalesStockPosition(positionLine(offer), cartonItemId);
  await offer
    .getByRole("combobox", { name: "Sales unit", exact: true })
    .selectOption("carton");
  await offer.getByLabel("Quantity", { exact: true }).fill("1.5");
  await offer.getByLabel("Net unit price", { exact: true }).fill("100.00");
  await openPositionDetails(positionLine(offer));
  await offer.getByLabel("Tax rate (%)", { exact: true }).fill("19");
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
  const offerCard = page.getByRole("article").filter({
    has: page.getByRole("heading", {
      name: `${recipient} · B2B · EUR`,
      exact: true,
    }),
  });
  await offerCard
    .getByRole("button", { name: "Release offer", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Release offer", exact: true })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  const accept = offerCard.getByRole("form", { name: "accept", exact: true });
  await accept.getByRole("checkbox").check();
  await accept
    .getByRole("button", { name: "Record acceptance", exact: true })
    .click();
  const takingOrder = postTo(page, `${base}/offers/${quoted.id}/order`);
  await offerCard
    .getByRole("button", { name: "Create order", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Create order", exact: true })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  const order = await body<{ id: string; lines: [{ id: string }] }>(
    await takingOrder,
  );
  expect(order.lines[0]).toMatchObject({
    quantity: "1.5",
    unitNet: "100.00",
    unitSnapshot: { unitCode: "carton", baseQuantity: 15 },
  });
  const orderCard = page.locator("section").filter({
    has: page.getByRole("heading", {
      name: `Order · ${recipient}`,
      exact: true,
    }),
  });
  const work = orderCard.getByRole("form", {
    name: "Synthetic carton test stock",
    exact: true,
  });
  const action = work.getByRole("combobox", { name: "Action", exact: true });
  const quantity = work.getByLabel(/^Quantity/u);
  await action.selectOption("reserve");
  await quantity.fill("1.5");
  const takingStock = postTo(page, `${base}/orders/${order.id}/reserve`);
  await work.getByRole("button", { name: "Record", exact: true }).click();
  expect((await takingStock).status()).toBe(200);

  for (const row of [
    { quantity: "0.5", baseQuantity: 5, net: "50.00", gross: "59.50" },
    { quantity: "1", baseQuantity: 10, net: "100.00", gross: "119.00" },
  ]) {
    await action.selectOption("deliver");
    await quantity.fill(row.quantity);
    const dispatching = postTo(page, `${base}/orders/${order.id}/deliver`);
    await work.getByRole("button", { name: "Record", exact: true }).click();
    const delivery = await body<{ id: string }>(await dispatching);
    const issue = orderCard.getByRole("form", { name: "issue", exact: true });
    await issue
      .getByRole("combobox", { name: "Released issuer", exact: true })
      .selectOption(issuerId);
    await issue.getByRole("checkbox").check();
    const issuing = postTo(page, `${base}/deliveries/${delivery.id}/issue`);
    await issue
      .getByRole("button", { name: "Invoice delivered quantity", exact: true })
      .click();
    const invoice = await body<{ id: string; snapshot: unknown }>(
      await issuing,
    );
    expect(invoice.snapshot).toMatchObject({
      total: row.gross,
      lines: [
        {
          amount: row.net,
          unitSnapshot: { unitCode: "carton", baseQuantity: row.baseQuantity },
        },
      ],
    });
    const pdf = await page.request.get(`${base}/invoices/${invoice.id}/pdf`);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toContain("application/pdf");
    await expect(issue).toHaveCount(0);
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
