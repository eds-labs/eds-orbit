import {
  chooseSalesCustomer,
  chooseSalesStockPosition,
} from "./ap08-search-helpers";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type {
  SalesDeliveryBooking,
  SalesDeliveryPreview,
} from "../../../packages/schemas/src/sales-delivery-assistant";
import type { SalesDocumentFlow } from "../../../packages/schemas/src/sales-document-flow";
import type {
  SalesInvoiceDraft,
  SalesInvoiceDraftContext,
} from "../../../packages/schemas/src/sales-invoice-draft";
import type {
  SalesInvoiceIssuePreview,
  SalesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue";
import type { SalesOrderConfirmation } from "../../../packages/schemas/src/sales-order-confirmation";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import type { SalesShippingReadiness } from "../../../packages/schemas/src/sales-shipping-readiness";
import type { StudioLayout } from "../../../packages/studio/src/layout";
import {
  salesOrderDraftStandardLayout,
  salesOrderStudioFieldIds,
} from "../../../packages/studio/src/sales-order-record";
import { revealDocumentActions } from "./ap08-header-helpers";
import { body, fixture, mutate, responseFor } from "./ap08-invoice-helpers";
import { positionLine } from "./ap08-position-helpers";
import {
  revealDraftBillingAddress,
  revealDraftPositions,
} from "./ap08-order-workspace-helpers";
import { expect, test, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 order fixture");

async function checkPdf(page: Page, path: string, expectedHash: string) {
  const response = await page.request.get(path);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/pdf");
  const bytes = await response.body();
  expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(expectedHash);
  return bytes;
}

async function createTaxedStock(page: Page, project: string) {
  const { items } = await body<{ items: { id: string; managedKind: string | null }[] }>(
    await page.request.get(`${project}/inventory/tax-classes`),
  );
  const taxClassId = items.find(({ managedKind }) => managedKind === "standard")?.id;
  expect(taxClassId).toBeTruthy();
  const sku = `AP45-${randomUUID().slice(0, 8).toUpperCase()}`;
  const article = await body<{ positions: [{ id: string }] }>(
    await mutate(page, `${project}/inventory/articles`, {
      sku,
      name: "Synthetic F01 sales position",
      baseUnitCode: "piece",
      location: "AP08.45 receipt",
      activate: true,
      master: { taxClassId },
    }),
  );
  return article.positions[0];
}

async function enterStockOrder(page: Page, itemId: string): Promise<Locator> {
  const { sales, customerId } = fixture();
  await page.goto(`${sales}/orders`);
  await page.getByRole("link", { name: "New order", exact: true }).click();
  const editor = page.getByTestId("sales-order-draft");
  await chooseSalesCustomer(
    editor.getByRole("combobox", { name: "Customer", exact: true }),
    customerId,
  );
  await revealDraftBillingAddress(editor);
  for (const [label, value] of Object.entries({
    Street: "45 Acceptance Lane",
    "Postal code": "10115",
    City: "Berlin",
    "Country code": "DE",
  })) {
    await editor.getByLabel(label, { exact: true }).fill(value);
  }
  await revealDraftPositions(page);
  await chooseSalesStockPosition(positionLine(editor), itemId);
  await editor.getByLabel("Quantity", { exact: true }).fill("10");
  await editor.getByLabel("Net unit price", { exact: true }).fill("100.00");
  await expect(editor.getByTestId("sales-total-tax")).toHaveText("190.00 EUR");
  return editor;
}

test("saves and releases a new stock order in one request on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const { api, sales } = fixture();
  const project = api.replace(/\/finance\/sales$/u, "");
  const stock = await createTaxedStock(page, project);
  const editor = await enterStockOrder(page, stock.id);
  const drafts = `${api}/order-drafts`;
  const writes: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && (path === drafts || path === `${drafts}/save-and-release`)) {
      writes.push(path);
    }
  });
  await expect(editor.getByRole("button", { name: "Save draft", exact: true })).toBeVisible();
  const releaseButton = editor.getByRole("button", { name: "Save & release", exact: true });
  await expect(releaseButton).toBeEnabled();
  const release = responseFor(page, `${drafts}/save-and-release`, "POST");
  await releaseButton.click();
  const result = await release;
  const { id } = await body<{ id: string }>(result);
  expect(result.request().postDataJSON()).toMatchObject({
    draft: { lines: [{ itemId: stock.id, quantity: 10 }] },
  });
  await expect(page.getByTestId("sales-order-detail")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`${sales}/record`);
  expect(new URL(page.url()).searchParams.get("id")).toBe(id);
  expect(writes).toEqual([`${drafts}/save-and-release`]);
  await expect(page.getByRole("dialog", { name: "Release order", exact: true })).toHaveCount(0);
  expect(await body(await page.request.get(`${api}/orders/${id}`))).toMatchObject({
    id,
    status: "open",
    lines: [{ quantity: 10, reserved: 0 }],
  });
});

async function createWarehouseShippingMethod(page: Page, api: string) {
  const master = api.replace(/\/sales$/u, "/shipping/master");
  const code = `READY-${randomUUID().slice(0, 8).toUpperCase()}`;
  const create = async (target: string, data: object) =>
    body<{ id: string }>(await mutate(page, `${master}/${target}`, { code, ...data }));
  const carrier = await create("carriers", {
    name: "Synthetic warehouse carrier",
    logoFileId: null,
    trackingUrlTemplate: null,
  });
  const sender = await create("senders", {
    name: "Synthetic dispatch warehouse",
    address: {
      name: "Synthetic dispatch warehouse",
      street: "55 Warehouse Lane",
      postalCode: "10115",
      city: "Berlin",
      country: "DE",
    },
  });
  const account = await create("accounts", {
    name: "Synthetic manual account",
    carrierId: carrier.id,
    customerNumber: null,
    contractReference: null,
    connectionId: null,
    environment: "manual",
    productCodes: ["standard"],
    capabilities: { tracking: false, pdfLabel: false, insurance: false },
  });
  return create("methods", {
    name: "Synthetic standard shipping",
    type: "standard",
    accountId: account.id,
    senderProfileId: sender.id,
    productCode: "standard",
    baseAmount: null,
    baseCurrency: null,
    taxClassId: null,
    transitDays: null,
    insuranceText: null,
    trackingRequired: false,
    mailEnabled: false,
    labelFormat: null,
    defaultPackagingId: null,
  });
}

test("shows shipping readiness separately and allows a partial shipment from the phone", async ({ page }) => {
  test.skip(process.env.E2E_AP08_PROCUREMENT !== "1", "requires the isolated Logistics fixture");
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const { api, sales, customerId } = fixture();
  const project = api.replace(/\/finance\/sales$/u, "");
  const method = await createWarehouseShippingMethod(page, api);
  const item = await createTaxedStock(page, project);
  await body(await mutate(page, `${project}/inventory/items/${item.id}/movements`, {
    externalKey: randomUUID(),
    kind: "receipt",
    delta: 6,
    reason: "Synthetic partial shipping receipt",
  }));
  const { id } = await body<{ id: string }>(await mutate(page, `${api}/order-drafts/save-and-release`, {
    requestId: randomUUID(),
    destinationKind: "delivery",
    draft: {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      address: {
        street: "45 Acceptance Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      terms: { shippingAddress: "billing", shippingMethodId: method.id },
      lines: [{
        id: randomUUID(),
        description: "Synthetic partial shipment",
        itemId: item.id,
        unit: "piece",
        quantity: 10,
        unitNet: "30.00",
        taxBasisPoints: 1900,
      }],
    },
  }));

  const readiness = `${api}/orders/${id}/shipping-readiness`;
  await page.goto(`${sales}/record?kind=order&id=${id}`);
  const record = page.getByTestId("sales-order-detail");
  const panel = record.getByRole("region", { name: "Shipping readiness", exact: true });
  const quantities = panel.getByRole("list", { name: "Quantities ready to ship" });
  await expect(panel.getByText("Shipping blocked", { exact: true })).toBeVisible();
  await expect(panel.getByText("Wait for full reservation or allow partial delivery.")).toBeVisible();
  await expect(quantities).toHaveCount(0);
  const partial = panel.getByRole("checkbox", { name: "Partial delivery allowed" });
  await expect(partial).not.toBeChecked();
  const saving = responseFor(page, `${readiness}/policy`, "PUT");
  await partial.press("Space");
  const saved = await saving;
  expect(saved.request().postDataJSON()).toEqual({ expectedPolicyVersion: 0, partialDeliveryAllowed: true });
  expect(await body(saved)).toEqual({ policyVersion: 1, partialDeliveryAllowed: true });
  await expect(partial).toBeChecked();
  await expect(partial).toBeFocused();
  await expect(panel.getByText("Partially ready to ship", { exact: true })).toBeVisible();
  await expect(quantities.getByRole("listitem")).toHaveCount(1);
  await expect(quantities.getByRole("listitem")).toContainText("Synthetic partial shipment");
  await expect(quantities.getByRole("listitem").locator("strong")).toHaveText(/^6(?:\s|$)/u);
  await expect(panel.getByText("Wait for full reservation or allow partial delivery.")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const readinessResponse = await page.request.get(readiness);
  expect(readinessResponse.headers()["cache-control"]).toContain("no-store");
  const state = await body<SalesShippingReadiness>(readinessResponse);
  expect(state).toMatchObject({
    state: "ready",
    partialDeliveryAllowed: true,
    lines: [{ ready: 6, outstanding: 10 }],
  });
  await body(await mutate(page, `${readiness}/confirm-pick`, {
    requestId: randomUUID(),
    readinessToken: state.readinessToken,
  }));
  await panel.getByRole("button", { name: "Refresh shipping readiness" }).click();
  await expect(panel.getByText("Picking in progress", { exact: true })).toBeVisible();
  await expect(panel.getByText("Picking has already been confirmed for this order.")).toBeVisible();
  await expect(partial).toHaveCount(0);
  await expect(quantities).toHaveCount(0);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${sales}/orders`);
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(state.orderReference);
  await search.press("Enter");
  await page.getByTestId("sales-orders-table").getByRole("button", {
    name: state.orderReference,
    exact: true,
  }).click();
  const quick = page.getByTestId("sales-order-quick");
  await expect(quick.getByRole("region", { name: "Shipping readiness", exact: true })
    .getByText("Picking in progress", { exact: true })).toBeVisible();

  await page.goto(`${sales}/record?kind=order&id=${id}`);
  await revealDocumentActions(record, "Prepare delivery");
  await record.getByRole("button", { name: "Prepare delivery", exact: true }).click();
  const assistant = page.getByTestId("sales-delivery-assistant");
  await expect(assistant.getByText("Synthetic standard shipping", { exact: true })).toBeVisible();
  await expect(assistant.getByRole("combobox", { name: "Shipping method" })).toHaveCount(0);
  const flow = `${api}/orders/${id}/delivery-assistant`;
  const previewing = responseFor(page, `${flow}/preview`, "POST");
  const booking = responseFor(page, `${flow}/book`, "POST");
  await assistant.getByRole("button", { name: "Book delivery", exact: true }).click();
  const preview = await previewing;
  expect(preview.request().postDataJSON()).toMatchObject({ shippingMethodId: method.id });
  await body(preview);
  const receipt = await booking;
  expect(receipt.request().postDataJSON()).toMatchObject({ shippingMethodId: method.id });
  expect(await body<SalesDeliveryBooking>(receipt)).toMatchObject({
    lines: [{ lineId: state.lines[0]!.lineId, quantity: 6 }],
  });
  await expect(assistant).toHaveCount(0);
  await expect(page.getByTestId("sales-delivery-booking-result")).toBeVisible();
});

test("A1–A3 F01: direct order, 6 + 4 delivered and 4 + 2 + 4 invoiced through the native workspace", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const { api, sales, issuerId } = fixture();
  const project = api.replace(/\/finance\/sales$/u, "");
  const stock = await createTaxedStock(page, project);
  async function stockIn(delta: number) {
    await body(
      await mutate(page, `${project}/inventory/items/${stock.id}/movements`, {
        externalKey: randomUUID(),
        kind: "receipt",
        delta,
        reason: "Synthetic F01 warehouse intake",
      }),
    );
  }
  async function inventory() {
    const { items } = await body<{
      items: { id: string; onHand: number; reserved: number }[];
    }>(await page.request.get(`${project}/inventory/items`));
    return items.find(({ id }) => id === stock.id);
  }
  await stockIn(6);

  const editor = await enterStockOrder(page, stock.id);
  const saving = responseFor(page, `${api}/order-drafts`, "POST");
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  const draft = await body<SalesOrderDraftView>(await saving);
  expect(draft).toMatchObject({
    status: "draft",
    amounts: { totals: { net: "1000.00", tax: "190.00", gross: "1190.00" } },
  });

  expect(await inventory()).toMatchObject({ onHand: 6, reserved: 0 });
  const orderPath = `${api}/orders/${draft.id}`;
  const recordURL = `${sales}/record?kind=order&id=${draft.id}`;
  const description = positionLine(editor).getByLabel("Description", { exact: true });
  await description.fill("Synthetic F01 revised before release");
  const releasing = responseFor(page, `${api}/order-drafts/save-and-release`, "POST");
  await editor.getByRole("button", { name: "Save & release", exact: true }).click();
  const result = await releasing;
  expect(await body<{ id: string }>(result)).toEqual({ id: draft.id });
  expect(result.request().postDataJSON()).toMatchObject({
    draftId: draft.id,
    patch: { expectedVersion: draft.version },
  });
  const record = page.getByTestId("sales-order-detail");
  await expect(record).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Release order", exact: true })).toHaveCount(0);
  const released = await body<{
    id: string;
    releaseVersion: number;
    lines: [{ id: string }];
  }>(await page.request.get(orderPath));
  expect(released).toMatchObject({
    id: draft.id,
    status: "open",
    offerId: null,
    lines: [{
      description: "Synthetic F01 revised before release",
      quantity: 10,
      reserved: 6,
      outstanding: 10,
    }],
  });
  const lineId = released.lines[0].id;

  await revealDocumentActions(record, "Issue order confirmation");
  await record
    .getByRole("button", { name: "Issue order confirmation", exact: true })
    .click();
  const issueConfirmation = page.getByRole("dialog", {
    name: "Issue order confirmation",
    exact: true,
  });
  await issueConfirmation
    .getByRole("combobox", { name: "Released issuer", exact: true })
    .selectOption(issuerId);
  const confirming = responseFor(page, `${orderPath}/confirmations`, "POST");
  await issueConfirmation
    .getByRole("button", { name: "Issue confirmation", exact: true })
    .click();
  const confirmation = await body<SalesOrderConfirmation>(await confirming);
  expect(confirmation.snapshot).toMatchObject({
    orderId: draft.id,
    orderRevision: released.releaseVersion,
    lines: [{ lineId }],
    totals: { net: "1000.00", tax: "190.00", gross: "1190.00" },
  });
  const confirmationPdf = `${api}/order-confirmations/${confirmation.id}/pdf`;
  const confirmationBytes = await checkPdf(
    page,
    confirmationPdf,
    confirmation.sha256,
  );

  const assistantPath = `${orderPath}/delivery-assistant`;
  async function deliver(
    quantity: number,
    outstanding: number,
    reserved: number,
  ) {
    await page.goto(recordURL);
    await revealDocumentActions(record, "Prepare delivery");
    await record
      .getByRole("button", { name: "Prepare delivery", exact: true })
      .click();
    const assistant = page.getByTestId("sales-delivery-assistant");
    if (mode === "studio" && quantity === 6) {
      await assistant.screenshot({
        path: testInfo.outputPath("f01-partial-delivery-selection.png"),
        animations: "disabled",
      });
    }
    const previewing = responseFor(page, `${assistantPath}/preview`, "POST");
    const booking = responseFor(page, `${assistantPath}/book`, "POST");
    await assistant
      .getByRole("button", { name: "Book delivery", exact: true })
      .click();
    const preview = await body<SalesDeliveryPreview>(await previewing);
    expect(preview.lines).toMatchObject([
      {
        lineId,
        quantity,
        outstanding,
        reserved,
        remaining: outstanding - quantity,
        additionalReservation: quantity - reserved,
      },
    ]);
    const response = await booking;
    const delivery = await body<SalesDeliveryBooking>(response);
    expect(delivery.lines).toEqual([{ lineId, quantity }]);
    expect(
      await body(
        await mutate(
          page,
          `${assistantPath}/book`,
          response.request().postDataJSON(),
        ),
      ),
    ).toEqual(delivery);
    expect(await inventory()).toMatchObject({ onHand: 0, reserved: 0 });
    return delivery;
  }

  expect(await inventory()).toMatchObject({ onHand: 6, reserved: 6 });
  const six = await deliver(6, 10, 6);
  expect(await body(await page.request.get(orderPath))).toMatchObject({
    status: "open",
    deliveries: [{ id: six.id }],
    lines: [{ delivered: 6, outstanding: 4, reserved: 0 }],
  });

  type ExpectedTotals = { net: string; tax: string; gross: string };
  async function issuePartial(
    delivery: SalesDeliveryBooking,
    quantity: number,
    totals: ExpectedTotals,
  ) {
    const draft = await body<SalesInvoiceDraft>(
      await mutate(page, `${api}/invoice-drafts`, {
        deliveryId: delivery.id,
        currency: "EUR",
        requestId: randomUUID(),
        lines: [{ lineId, quantity }],
      }),
    );
    expect(draft.totals).toMatchObject(totals);
    const path = `${api}/invoice-drafts/${draft.id}`;
    await page.goto(`${sales}/record?kind=invoice&mode=draft&id=${draft.id}`);
    await page
      .getByTestId("sales-invoice-draft")
      .getByRole("button", { name: "Issue invoice", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Issue invoice",
      exact: true,
    });
    await dialog
      .getByRole("combobox", { name: /issuer/i })
      .selectOption(issuerId);
    await dialog
      .getByLabel("Issue date", { exact: true })
      .fill(new Date().toISOString().slice(0, 10));
    await dialog
      .getByLabel(/^Due date/)
      .fill(new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
    const previewing = responseFor(page, `${path}/issue-preview`, "POST");
    await dialog
      .getByRole("button", { name: "Preview issuance", exact: true })
      .click();
    expect(
      await body<SalesInvoiceIssuePreview>(await previewing),
    ).toMatchObject({ totals, lines: [{ lineId, quantity }] });
    const issuing = responseFor(page, `${path}/issue`, "POST");
    await dialog
      .getByRole("button", { name: "Confirm issue", exact: true })
      .click();
    const response = await issuing;
    const invoice = await body<SalesInvoiceIssueReceipt>(response);
    await expect(
      page
        .getByTestId("sales-invoice-detail")
        .getByRole("heading", { name: invoice.number, exact: true }),
    ).toBeVisible();
    expect(
      await body(
        await mutate(page, `${path}/issue`, response.request().postDataJSON()),
      ),
    ).toEqual(invoice);
    await checkPdf(page, `${api}/invoices/${invoice.id}/pdf`, invoice.sha256);
    return invoice;
  }
  async function balance(delivery: SalesDeliveryBooking) {
    return (
      await body<SalesInvoiceDraftContext>(
        await page.request.get(
          `${api}/deliveries/${delivery.id}/invoice-draft-context`,
        ),
      )
    ).lines[0];
  }

  const first = await issuePartial(six, 4, {
    net: "400.00",
    tax: "76.00",
    gross: "476.00",
  });
  expect(await balance(six)).toMatchObject({
    delivered: 6,
    invoiced: 4,
    available: 2,
  });
  const second = await issuePartial(six, 2, {
    net: "200.00",
    tax: "38.00",
    gross: "238.00",
  });
  expect(await balance(six)).toMatchObject({
    delivered: 6,
    invoiced: 6,
    available: 0,
  });

  await stockIn(4);
  const four = await deliver(4, 4, 0);
  const final = await issuePartial(four, 4, {
    net: "400.00",
    tax: "76.00",
    gross: "476.00",
  });
  expect(await balance(four)).toMatchObject({
    delivered: 4,
    invoiced: 4,
    available: 0,
  });
  expect(await body(await page.request.get(orderPath))).toMatchObject({
    status: "closed",
    lines: [{ delivered: 10, outstanding: 0, reserved: 0 }],
  });
  const actual = await body<SalesDocumentFlow>(
    await page.request.get(`${orderPath}/document-flow?lineId=${lineId}`),
  );
  expect(actual).toMatchObject({ deliveryStatus: "delivered", partial: false });
  expect(
    actual.nodes
      .filter(({ kind }) => kind === "delivery")
      .map(({ id }) => id)
      .sort(),
  ).toEqual([six.id, four.id].sort());
  expect(
    actual.nodes
      .filter(({ kind }) => kind === "invoice")
      .map(({ id }) => id)
      .sort(),
  ).toEqual([first.id, second.id, final.id].sort());
  for (const [deliveryId, invoiceId, quantity] of [
    [six.id, first.id, 4],
    [six.id, second.id, 2],
    [four.id, final.id, 4],
  ] as const) {
    expect(actual.edges).toContainEqual(
      expect.objectContaining({
        from: `delivery:${deliveryId}`,
        to: `invoice:${invoiceId}`,
        positions: [
          expect.objectContaining({
            orderId: released.id,
            orderLineId: lineId,
            quantity,
          }),
        ],
      }),
    );
  }
  expect(await checkPdf(page, confirmationPdf, confirmation.sha256)).toEqual(
    confirmationBytes,
  );
});

test("S3: an optional field hidden in a published edit layout survives a sparse native save", async ({
  page,
}) => {
  test.skip(mode !== "studio", "publication requires the Studio designer");
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const { api, sales, customerId } = fixture();
  const drafts = `${api}/order-drafts`;
  const promisedDeliveryOn = "2026-12-29";
  const draft = await body<SalesOrderDraftView>(
    await mutate(page, drafts, {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      promisedDeliveryOn,
      address: {
        street: "18 Original Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description: "Synthetic retained delivery date",
          unit: "hour",
          quantity: 1,
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  const edit = `${sales}/record?kind=order&id=${draft.id}&mode=edit`;
  const editor = page.getByTestId("sales-order-draft");
  await page.goto(edit);
  const promised = editor.getByLabel("Promised delivery date", { exact: true });
  await expect(promised).toHaveValue(promisedDeliveryOn);

  const view = `${api.replace(/\/finance\/sales$/u, "")}/studio/views/sales.order.detail`;
  const { revision } = await body<{ revision: number }>(
    await page.request.get(view),
  );
  const standard = salesOrderDraftStandardLayout("en");
  type Node = StudioLayout["nodes"][number];
  function withoutDate(nodes: Node[]): Node[] {
    return nodes.flatMap<Node>((node) => {
      if (
        node.kind === "field" &&
        node.fieldId === salesOrderStudioFieldIds.promisedDeliveryOn
      )
        return [];
      return [
        "children" in node
          ? { ...node, children: withoutDate(node.children) }
          : node,
      ];
    });
  }
  const saved = await body<{ revision: number }>(
    await mutate(
      page,
      `${view}/draft`,
      {
        expectedRevision: revision,
        name: "Synthetic optional-field test",
        layout: { ...standard, nodes: withoutDate(standard.nodes) },
      },
      "PUT",
    ),
  );
  const published = await body<{ revision: number }>(
    await mutate(page, `${view}/publish`, { expectedRevision: saved.revision }),
  );
  try {
    await page.goto(edit);
    const street = editor.getByLabel("Street", { exact: true });
    await expect(street).toHaveValue("18 Original Lane");
    await expect(promised).toHaveCount(0);
    await street.fill("20 Updated Lane");
    const saving = responseFor(page, `${drafts}/${draft.id}`, "PATCH");
    await editor
      .getByRole("button", { name: "Save draft", exact: true })
      .click();
    const response = await saving;
    expect(response.request().postDataJSON()).toMatchObject({
      expectedVersion: draft.version,
      address: { street: "20 Updated Lane" },
    });
    expect(response.request().postDataJSON()).not.toHaveProperty(
      "promisedDeliveryOn",
    );
    expect(await body<SalesOrderDraftView>(response)).toMatchObject({
      version: draft.version + 1,
      promisedDeliveryOn,
    });
  } finally {
    await body(
      await mutate(page, `${view}/restore-standard`, {
        expectedRevision: published.revision,
      }),
    );
  }
  await page.goto(edit);
  await expect(promised).toHaveValue(promisedDeliveryOn);
  await revealDraftBillingAddress(editor);
  await expect(editor.getByLabel("Street", { exact: true })).toHaveValue(
    "20 Updated Lane",
  );
});
