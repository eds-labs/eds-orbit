import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesDeliveryBooking } from "../../../packages/schemas/src/sales-delivery-assistant";
import type {
  SalesInvoiceDraft,
  SalesInvoiceDraftContext,
} from "../../../packages/schemas/src/sales-invoice-draft";
import type {
  SalesInvoiceIssuePreview,
  SalesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue";
import type { SalesOrderConfirmation } from "../../../packages/schemas/src/sales-order-confirmation";
import { inspectAndSend } from "./ap08-acceptance-chain-output";
import { revealDocumentActions } from "./ap08-header-helpers";
import { body, fixture, mutate, responseFor } from "./ap08-invoice-helpers";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import {
  chooseSalesCustomer,
  chooseSalesStockPosition,
} from "./ap08-search-helpers";
import { expect, test, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  !existsSync(SEED) ||
    process.env.E2E_AP08_MODE !== "studio" ||
    process.env.E2E_AP08_OUTPUT !== "1" ||
    process.env.E2E_AP08_COMPOSER !== "1" ||
    process.env.E2E_AP08_INVOICE_ISSUANCE !== "1",
  "needs the licensed AP08 browser fixture and synthetic Mail worker",
);

async function confirmed<T>(
  page: Page,
  scope: Locator,
  action: string,
  path: string,
) {
  await scope.getByRole("button", { name: action, exact: true }).click();
  const response = responseFor(page, path, "POST");
  await page
    .getByRole("dialog", { name: action, exact: true })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  return body<T>(await response);
}

test("E2E-01–03 follows a stock sale from a new offer to invoice with four exact PDF and Mail receipts", async ({
  page,
}, info) => {
  test.setTimeout(240_000);
  const { api, sales, customerId, issuerId } = fixture();
  const {
    positions: { itemId },
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positions: { itemId: string };
  };
  const inventory = api.replace(/\/finance\/sales$/u, "/inventory/items");
  const stock = async () => {
    const { items } = await body<{
      items: { id: string; onHand: number; reserved: number }[];
    }>(await page.request.get(inventory));
    return items.find((item) => item.id === itemId)!;
  };
  const screenshot = async (scene: string) => {
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual((page.viewportSize()?.width ?? 0) + 1);
    await page.screenshot({
      path: info.outputPath(`${scene}.png`),
      animations: "disabled",
    });
  };
  await signIn(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${sales}/offers`);
  await body(
    await mutate(page, `${inventory}/${itemId}/movements`, {
      externalKey: randomUUID(),
      kind: "receipt",
      delta: 3,
      reason: "Synthetic AP08 stock intake",
    }),
  );
  const initialStock = await stock();
  const recipient = `Synthetic AP08 acceptance ${randomUUID().slice(0, 7)}`;
  const handover = "Agreed local handover";
  await page.getByRole("link", { name: "New offer", exact: true }).click();
  const editor = page.getByRole("form", { name: "offer", exact: true });
  await chooseSalesCustomer(
    editor.getByRole("combobox", { name: "Customer", exact: true }),
    customerId,
  );
  await editor.getByLabel("Recipient name", { exact: true }).fill(recipient);
  await editor
    .getByLabel("Billing address", { exact: true })
    .fill("8 Example Lane, 10115 Berlin");
  await editor.getByLabel("Country code", { exact: true }).fill("DE");
  const terms = editor.getByRole("combobox", {
    name: "Delivery terms",
    exact: true,
  });
  if (!(await terms.isVisible()))
    await editor
      .getByRole("button", { name: "More conditions", exact: true })
      .click();
  await terms.selectOption("custom");
  await editor
    .getByRole("combobox", { name: "Fulfilment method", exact: true })
    .selectOption("delivery");
  await editor.getByLabel("Destination country (ISO code)", { exact: true }).fill("DE");
  await editor
    .getByLabel("Delivery terms text", { exact: true })
    .fill(handover);
  await editor
    .getByRole("region", { name: "More conditions", exact: true })
    .getByRole("button", { name: "Close", exact: true })
    .click();
  const line = positionLine(editor);
  await chooseSalesStockPosition(line, itemId);
  const description = "Synthetic acceptance grid kit";
  await line
    .getByLabel("Service / description", { exact: true })
    .fill(description);
  await line.getByLabel("Quantity", { exact: true }).fill("3");
  await line.getByLabel("Net unit price", { exact: true }).fill("30.00");
  await openPositionDetails(line);
  const taxRate = line.getByLabel("Tax rate (%)", { exact: true });
  await expect(taxRate).toHaveValue("19");
  await expect(taxRate).not.toBeEditable();
  await expect(editor.getByTestId("sales-total-gross")).toHaveText(
    "107.10 EUR",
  );

  const offers = `${api}/offers`;
  const created = responseFor(page, offers, "POST");
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  const offer = await body<{
    id: string;
    externalKey: string;
    revision: number;
    snapshot: { lines: [{ id: string; itemId: string }] };
  }>(await created);
  expect(offer.revision).toBe(1);
  expect(offer.snapshot.lines[0].itemId).toBe(itemId);
  await page.getByRole("link", { name: "Review offer", exact: true }).click();
  const offerView = page.getByTestId("sales-offer-detail");
  const offerPath = `${offers}/${offer.id}`;
  await confirmed(page, offerView, "Release offer", `${offerPath}/release`);
  await screenshot("released-offer");
  const offerOutput = await inspectAndSend(
    page,
    "offer",
    offer.id,
    [recipient, "107.10"],
    screenshot,
  );
  await confirmed(page, offerView, "Record acceptance", `${offerPath}/accept`);
  const order = await confirmed<{
    id: string;
    offerId: string;
    status: string;
  }>(page, offerView, "Create order", `${offerPath}/order`);
  expect(order).toMatchObject({ offerId: offer.id, status: "open" });
  await expect(page).toHaveURL(new RegExp(`kind=order.*id=${order.id}`));
  const orderView = page.getByTestId("sales-order-detail");
  await expect(
    orderView.getByRole("button", { name: "Release order", exact: true }),
  ).toHaveCount(0);
  expect(
    await body(await page.request.get(`${api}/records/order/${order.id}`)),
  ).toMatchObject({
    source: { id: offer.id, revision: 1 },
    deliveryDetails: { deliveryTerms: handover },
    lines: [
      {
        sourceOfferLineId: offer.snapshot.lines[0].id,
        description,
        unitNet: "30.00",
        quantity: 3,
      },
    ],
  });

  await orderView
    .getByRole("button", { name: "Follow-up documents", exact: true })
    .click();
  await orderView.getByRole("link", { name: /^Open source offer/ }).click();
  await expect(page).toHaveURL(new RegExp(`kind=offer.*id=${offer.id}`));
  await offerView.getByRole("link", { name: /^Open order\b/ }).click();
  await expect(page).toHaveURL(new RegExp(`kind=order.*id=${order.id}`));
  expect(
    await body(
      await page.request.get(
        `${api}/orders?q=${encodeURIComponent(offer.externalKey)}`,
      ),
    ),
  ).toMatchObject({ total: 1, items: [{ id: order.id }] });

  await page.setViewportSize({ width: 1440, height: 900 });
  const orderPath = `${api}/orders/${order.id}`;
  await orderView.getByRole("button", { name: "Output", exact: true }).click();
  await orderView
    .getByRole("button", { name: "Issue order confirmation", exact: true })
    .click();
  const confirmationDialog = page.getByRole("dialog", {
    name: "Issue order confirmation",
    exact: true,
  });
  await confirmationDialog
    .getByRole("combobox", { name: "Released issuer", exact: true })
    .selectOption(issuerId);
  const issued = responseFor(page, `${orderPath}/confirmations`, "POST");
  await confirmationDialog
    .getByRole("button", { name: "Issue confirmation", exact: true })
    .click();
  const confirmation = await body<SalesOrderConfirmation>(await issued);
  await expect(page).toHaveURL(
    new RegExp(`kind=confirmation.*id=${confirmation.id}`),
  );
  expect(confirmation.snapshot).toMatchObject({
    orderId: order.id,
    orderRevision: 1,
    deliveryTerms: handover,
    totals: { net: "90.00", tax: "17.10", gross: "107.10" },
  });
  await screenshot("issued-confirmation");
  const confirmationOutput = await inspectAndSend(
    page,
    "confirmation",
    confirmation.id,
    [recipient, "107.10"],
    screenshot,
  );
  expect(confirmationOutput.document.sha256).toBe(confirmation.sha256);
  await page.getByRole("link", { name: "Back to order", exact: true }).click();
  await expect(orderView).toBeVisible();

  await revealDocumentActions(page, "Prepare delivery");
  await page
    .getByRole("button", { name: "Prepare delivery", exact: true })
    .click();
  const assistant = page.getByTestId("sales-delivery-assistant");
  const flow = `${orderPath}/delivery-assistant`;
  await screenshot("delivery-assistant");
  expect(await stock()).toEqual(initialStock);
  const reviewed = responseFor(page, `${flow}/preview`, "POST");
  const booked = responseFor(page, `${flow}/book`, "POST");
  await assistant
    .getByRole("button", { name: "Book delivery", exact: true })
    .click();
  expect(await body(await reviewed)).toMatchObject({
    lines: [{ quantity: 3, remaining: 0 }],
  });
  const delivery = await body<SalesDeliveryBooking>(await booked);
  expect(await stock()).toMatchObject({
    onHand: initialStock.onHand - 3,
    reserved: initialStock.reserved,
  });
  const deliveredOrder = {
    status: "closed",
    deliveries: [{ id: delivery.id }],
    lines: [{ delivered: 3, outstanding: 0 }],
  };
  expect(await body(await page.request.get(orderPath))).toMatchObject({
    ...deliveredOrder,
    invoices: [],
  });
  await page
    .getByTestId("sales-delivery-booking-result")
    .getByRole("link", { name: "Open delivery note", exact: true })
    .click();
  await expect(page.getByTestId("sales-delivery-detail")).toContainText(
    delivery.reference,
  );
  const deliveryOutput = await inspectAndSend(
    page,
    "delivery",
    delivery.id,
    [description, "Quantity: 3 piece"],
    screenshot,
  );
  await page
    .getByTestId("sales-document-header")
    .getByRole("link", { name: /^Order /u })
    .click();
  await expect(page).toHaveURL(new RegExp(`kind=order.*id=${order.id}`));
  await revealDocumentActions(page, "Open delivery note", "link");
  await page
    .getByTestId("sales-document-header")
    .getByRole("link", { name: "Open delivery note", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`kind=delivery.*id=${delivery.id}`));

  await page.setViewportSize({ width: 1920, height: 1080 });
  await page
    .getByRole("link", { name: "Create invoice draft", exact: true })
    .click();
  const draftEditor = page.getByTestId("sales-invoice-draft");
  await expect(
    draftEditor.getByLabel(`Invoice quantity for ${description}`, {
      exact: true,
    }),
  ).toHaveValue("3");
  const source = `${api}/deliveries/${delivery.id}/invoice-draft-context`;
  expect(
    await body<SalesInvoiceDraftContext>(await page.request.get(source)),
  ).toMatchObject({ lines: [{ delivered: 3, available: 3, invoiced: 0 }] });
  const postedDraft = responseFor(page, `${api}/invoice-drafts`, "POST");
  await draftEditor
    .getByRole("button", { name: "Save draft", exact: true })
    .click();
  const draft = await body<SalesInvoiceDraft>(await postedDraft);
  await draftEditor
    .getByRole("button", { name: "Issue invoice", exact: true })
    .click();
  const invoiceDialog = page.getByRole("dialog", {
    name: "Issue invoice",
    exact: true,
  });
  await invoiceDialog
    .getByRole("combobox", { name: /issuer/i })
    .selectOption(issuerId);
  const due = new Date(delivery.deliveredOn);
  due.setUTCDate(due.getUTCDate() + 30);
  await invoiceDialog.getByLabel("Issue date", { exact: true }).fill(delivery.deliveredOn);
  await invoiceDialog.getByLabel(/^Due date/).fill(due.toISOString().slice(0, 10));
  const draftPath = `${api}/invoice-drafts/${draft.id}`;
  const issuePreview = responseFor(page, `${draftPath}/issue-preview`, "POST");
  await invoiceDialog
    .getByRole("button", { name: "Preview issuance", exact: true })
    .click();
  expect(
    await body<SalesInvoiceIssuePreview>(await issuePreview),
  ).toMatchObject({
    draftId: draft.id,
    totals: { net: "90.00", tax: "17.10", gross: "107.10" },
  });
  await screenshot("invoice-assistant");
  const issuedInvoice = responseFor(page, `${draftPath}/issue`, "POST");
  await invoiceDialog
    .getByRole("button", { name: "Confirm issue", exact: true })
    .click();
  const invoice = await body<SalesInvoiceIssueReceipt>(await issuedInvoice);
  await expect(
    page.getByTestId("sales-invoice-detail").getByRole("heading", {
      name: invoice.number,
      exact: true,
    }),
  ).toBeVisible();
  const invoiceOutput = await inspectAndSend(
    page,
    "invoice",
    invoice.id,
    [description, "107.10"],
    screenshot,
  );
  expect(invoiceOutput.document.sha256).toBe(invoice.sha256);
  await page
    .getByRole("link", { name: "Back to delivery note", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`kind=delivery.*id=${delivery.id}`));
  await revealDocumentActions(page, "Open invoice", "link");
  await page
    .getByTestId("sales-document-header")
    .getByRole("link", { name: "Open invoice", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`kind=invoice.*id=${invoice.id}`));
  expect(
    await body<SalesInvoiceDraftContext>(await page.request.get(source)),
  ).toMatchObject({ lines: [{ delivered: 3, available: 0, invoiced: 3 }] });
  expect(await body(await page.request.get(draftPath))).toMatchObject({
    status: "issued",
    issuedInvoiceId: invoice.id,
  });
  expect(await body(await page.request.get(orderPath))).toMatchObject({
    ...deliveredOrder,
    invoices: [
      { id: invoice.id, number: invoice.number, deliveryIds: [delivery.id] },
    ],
  });
  expect(await stock()).toMatchObject({ onHand: initialStock.onHand - 3 });
  for (const { document, pdfPath } of [
    offerOutput,
    confirmationOutput,
    deliveryOutput,
    invoiceOutput,
  ]) {
    const result = await page.request.get(pdfPath);
    expect(result.status()).toBe(200);
    expect(result.headers()["etag"]).toBe(`"${document.sha256}"`);
  }
});
