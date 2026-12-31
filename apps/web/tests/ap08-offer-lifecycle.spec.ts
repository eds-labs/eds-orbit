import { chooseSalesCustomer } from "./ap08-search-helpers";
import { createHash, randomUUID } from "node:crypto";
import type { SalesOrderConfirmation } from "../../../packages/schemas/src/sales-order-confirmation";
import { body, mutate } from "./ap08-invoice-helpers";
import { existsSync, readFileSync } from "node:fs";
import {
  salesOfferDraftStandardLayout,
  salesOfferQuickStandardLayout,
  salesOfferStudioFieldIds,
} from "../../../packages/studio/src/sales-offer-editor";
import { salesOfferListTable } from "../../../packages/studio/src/sales-offer-list";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import { revealDocumentActions } from "./ap08-header-helpers";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
const before = process.env.E2E_AP08_UX22_PHASE === "before";
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 Sales fixture");

function fixture() {
  const {
    positionProjectId: id,
    projectId,
    positions,
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    projectId: string;
    positions: { customerId: string; issuerId: string; serviceArticleId: string };
  };
  return {
    offers: `/p/${id}/sales/offers`,
    detail: `/p/${id}/sales/record?kind=offer`,
    api: `/api/projects/${id}`,
    other: `/api/projects/${projectId}`,
    ...positions,
  };
}

const form = (page: Page) =>
  page.getByRole("form", { name: /^(offer|Edit offer draft)$/u });
const full = (page: Page) => page.getByTestId("sales-offer-detail");
const quick = (page: Page) => page.getByTestId("sales-offer-quick");
const origin = (page: Page) => ({ origin: new URL(page.url()).origin });

type OfferIdentity = {
  id: string;
  externalKey: string;
  revision: number;
  snapshot: { lines: Array<{ id: string; description: string }> };
};

function postResponse(page: Page, path: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === "POST",
  );
}

async function action(
  page: Page,
  where: ReturnType<Page["getByTestId"]>,
  label: string,
  path: string,
) {
  await where.getByRole("button", { name: label, exact: true }).click();
  const result = postResponse(page, path);
  await page
    .getByRole("dialog", { name: label })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  const response = await result;
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

test("revises an offer from Quick and full, accepts only the current release and converts once", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const { offers, detail, api, other, customerId, issuerId, serviceArticleId } = fixture();
  const base = `${api}/finance/sales/offers`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto(offers);
  await page.getByRole("link", { name: "New offer", exact: true }).click();
  const draft = form(page);
  await chooseSalesCustomer(
    draft.getByRole("combobox", { name: "Customer", exact: true }),
    `customer:${customerId}`,
  );
  const recipient = `Synthetic AP08 Offer ${randomUUID().slice(0, 7)}`;
  await draft.getByLabel("Recipient name", { exact: true }).fill(recipient);
  await draft
    .getByLabel("Billing address", { exact: true })
    .fill("8 Offer Lane, Berlin");
  await draft.getByLabel("Country code", { exact: true }).fill("DE");
  const validThrough = new Date(Date.now() + 60 * 86400_000)
    .toISOString()
    .slice(0, 10);
  await draft.getByLabel("Valid through", { exact: true }).fill(validThrough);
  const delivery = draft.getByRole("combobox", {
    name: "Delivery terms",
    exact: true,
  });
  if (!(await delivery.isVisible())) {
    await draft
      .getByRole("button", { name: "More conditions", exact: true })
      .click();
  }
  await delivery.selectOption("custom");
  await draft
    .getByRole("combobox", { name: "Fulfilment method", exact: true })
    .selectOption("service");
  await draft
    .getByLabel("Destination country (ISO code)", { exact: true })
    .fill("DE");
  await draft
    .getByLabel("Delivery terms text", { exact: true })
    .fill("Agreed local handover");
  await draft
    .getByRole("region", { name: "More conditions", exact: true })
    .getByRole("button", { name: "Close", exact: true })
    .click();
  const firstLine = positionLine(draft);
  await firstLine
    .getByRole("combobox", { name: "Item or service", exact: true })
    .fill("AP08-SERVICE-TAX");
  await page
    .locator(`[role="option"][data-choice-id="article:${serviceArticleId}"]`)
    .click();
  await openPositionDetails(firstLine);
  await draft
    .getByRole("textbox", { name: "Service / description", exact: true })
    .fill("Synthetic first revision");
  await draft.getByLabel("Quantity", { exact: true }).fill("1.5");
  await draft.getByLabel("Net unit price", { exact: true }).fill("100.00");
  await openPositionDetails(positionLine(draft));
  const taxRate = draft.getByLabel("Tax rate (%)", { exact: true });
  await expect(taxRate).toHaveValue("19");
  await expect(taxRate).not.toBeEditable();
  await expect(draft.getByTestId("sales-total-net")).toHaveText("150.00 EUR");
  const firstWrite = postResponse(page, base);
  await draft.getByRole("button", { name: "Save draft", exact: true }).click();
  const first = await firstWrite;
  expect(first.status(), await first.text()).toBe(200);
  const saved = (await first.json()) as OfferIdentity;
  expect(saved.snapshot.lines[0]).toMatchObject({
    unitSnapshot: { unitCode: "hour" },
    taxBasisPoints: 1900,
  });
  await page.getByRole("link", { name: "Review offer", exact: true }).click();
  await expect(
    full(page).getByText("Draft", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    full(page).getByRole("button", {
      name: "Record acceptance",
      exact: true,
      includeHidden: true,
    }),
  ).toHaveCount(0);
  await action(
    page,
    full(page),
    "Release offer",
    `${base}/${saved.id}/release`,
  );
  await expect(
    full(page).getByRole("button", { name: "Record acceptance", exact: true }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Back to offers", exact: true }).click();
  await page
    .getByTestId("sales-offers-table")
    .getByRole("button", { name: saved.externalKey, exact: true })
    .click();
  await expect(quick(page)).toBeVisible();
  await revealDocumentActions(quick(page));
  await quick(page)
    .getByRole("button", { name: "Create revision", exact: true })
    .click();
  const quickEditor = form(page);
  await openPositionDetails(positionLine(quickEditor));
  const description = positionLine(quickEditor).getByRole("textbox", {
    name: "Service / description",
    exact: true,
  });
  await description.fill("Discard this quick revision");
  await quickEditor
    .getByRole("combobox", { name: "Payment conditions", exact: true })
    .selectOption("custom");
  await quickEditor
    .getByRole("button", { name: "Save draft", exact: true })
    .click();
  const invalidPayment = quickEditor.getByRole("alert").filter({
    hasText: "Select at least one payment condition.",
  });
  await expect(invalidPayment).toBeInViewport();
  await expect(page.locator(":focus").getByRole("alert")).toHaveText(
    "Select at least one payment condition.",
  );
  const original = await page.request.get(
    `${api}/finance/sales/records/offer/${saved.id}`,
  );
  expect(original.status(), await original.text()).toBe(200);
  expect(await original.json()).toMatchObject({
    lines: [{ description: "Synthetic first revision" }],
  });
  await quickEditor
    .getByRole("button", { name: "Discard changes", exact: true })
    .click();
  await openPositionDetails(positionLine(quickEditor));
  await expect(description).toHaveValue("Synthetic first revision");
  await expect(invalidPayment).toHaveCount(0);
  await form(page)
    .getByRole("textbox", { name: "Service / description", exact: true })
    .fill("Synthetic shared revision");
  await page
    .getByRole("link", { name: "Open full editor", exact: true })
    .click();
  await expect(
    form(page).getByRole("link", { name: "Back to offers", exact: true }),
  ).toBeVisible();
  await openPositionDetails(positionLine(form(page)));
  await expect(
    form(page).getByRole("textbox", { name: "Service / description", exact: true }),
  ).toHaveValue("Synthetic shared revision");
  await expect(
    form(page).getByLabel("Valid through", { exact: true }),
  ).toHaveValue(validThrough);
  await form(page).getByLabel("Net unit price", { exact: true }).fill("120.00");
  await expect(
    form(page).getByText("Loading customer addresses…", { exact: true }),
  ).toBeHidden();
  await expect(form(page).getByTestId("sales-total-net")).toHaveText(
    "180.00 EUR",
  );
  const revisedWrite = postResponse(page, base);
  await form(page)
    .getByRole("button", { name: /Save.*revision|Save draft/u })
    .click();
  const revised = await revisedWrite;
  expect(revised.status(), await revised.text()).toBe(200);
  const second = (await revised.json()) as OfferIdentity;
  expect(second).toMatchObject({
    revision: 2,
    externalKey: saved.externalKey,
    snapshot: {
      lines: [
        {
          id: saved.snapshot.lines[0]!.id,
          description: "Synthetic shared revision",
        },
      ],
    },
  });

  const stale = await page.request.post(`${base}/${saved.id}/accept`, {
    headers: origin(page),
    data: { confirmed: true },
  });
  expect(stale.status()).toBe(409);
  expect(await stale.json()).toMatchObject({
    error: { code: "OFFER_SUPERSEDED" },
  });
  await page.goto(`${detail}&id=${saved.id}`);
  await expect(
    full(page).getByText("Superseded", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    full(page).getByRole("button", {
      name: "Record acceptance",
      exact: true,
      includeHidden: true,
    }),
  ).toHaveCount(0);

  await page.goto(`${detail}&id=${second.id}`);
  await action(
    page,
    full(page),
    "Release offer",
    `${base}/${second.id}/release`,
  );
  await action(
    page,
    full(page),
    "Record acceptance",
    `${base}/${second.id}/accept`,
  );
  const sales = `${api}/finance/sales`;
  const writes: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (
      path.startsWith(sales) &&
      request.method() !== "GET" &&
      !path.endsWith("/preview")
    )
      writes.push(path);
  });
  const createOrder = full(page).getByRole("button", {
    name: "Create order",
    exact: true,
  });
  await createOrder.click();
  const review = page.getByRole("dialog", {
    name: "Create order",
    exact: true,
  });
  if (!before) {
    await expect(
      review.getByTestId("sales-offer-conversion-review"),
    ).toContainText("Synthetic shared revision");
    await expect(review).toContainText(saved.externalKey);
    await expect(review).toContainText("Agreed local handover");
    await expect(review).toContainText("120.00");
    await expect(review).toContainText("EUR");
    await expect(review).toContainText(recipient);
    expect(writes).toEqual([]);
  }
  await review.screenshot({
    path: testInfo.outputPath("offer-conversion-review.png"),
  });
  if (before) return;
  const orderPath = `${base}/${second.id}/order`;
  const created = postResponse(page, orderPath);
  await review.getByRole("button", { name: "Confirm", exact: true }).click();
  const rawOrder = await body<{
    id: string;
    offerId: string;
    version: number;
    status: string;
  }>(await created);
  expect(rawOrder).toMatchObject({ offerId: second.id, status: "open" });
  await expect(page).toHaveURL(new RegExp(`kind=order.*id=${rawOrder.id}`));
  const replay = await page.request.post(`${base}/${second.id}/order`, {
    headers: origin(page),
    data: {},
  });
  expect(replay.status()).toBe(200);
  expect(await replay.json()).toMatchObject({ id: rawOrder.id });
  const scope = `${api}/finance/sales/records/order/${rawOrder.id}`;
  const order = await page.request.get(scope);
  expect(await order.json()).toMatchObject({
    source: { id: second.id, revision: 2 },
    deliveryDetails: { deliveryTerms: "Agreed local handover" },
    lines: [
      {
        sourceOfferLineId: saved.snapshot.lines[0]!.id,
        description: "Synthetic shared revision",
        unitNet: "120.00",
        quantity: "1.5",
        unitSnapshot: { unitCode: "hour", baseQuantity: null },
      },
    ],
  });
  expect(
    (
      await page.request.get(`${other}/finance/sales/offers/${second.id}`)
    ).status(),
  ).toBe(404);
  const orderRecord = page.getByTestId("sales-order-detail");
  await expect(orderRecord).toBeVisible();
  await expect(
    orderRecord.getByRole("button", { name: "Release order", exact: true }),
  ).toHaveCount(0);
  await orderRecord
    .getByRole("button", { name: "Follow-up documents", exact: true })
    .click();
  const source = orderRecord.getByRole("link", { name: /^Open source offer/ });
  await expect(source).toBeVisible();
  await source.press("Enter");
  await expect(full(page)).toBeVisible();
  expect(new URL(page.url()).searchParams.get("id")).toBe(second.id);
  const linked = full(page).getByRole("link", { name: /^Open order\b/ });
  await expect(linked).toBeVisible();
  await expect(
    full(page).getByRole("button", { name: "Create order", exact: true }),
  ).toHaveCount(0);
  await linked.click();
  await expect(orderRecord).toBeVisible();

  const orderEndpoint = `${sales}/orders/${rawOrder.id}`;
  async function issue() {
    await orderRecord
      .getByRole("button", { name: "Output", exact: true })
      .click();
    await orderRecord
      .getByRole("button", { name: "Issue order confirmation", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Issue order confirmation",
      exact: true,
    });
    await dialog
      .getByRole("combobox", { name: "Released issuer", exact: true })
      .selectOption(issuerId);
    const issued = postResponse(page, `${orderEndpoint}/confirmations`);
    await dialog
      .getByRole("button", { name: "Issue confirmation", exact: true })
      .click();
    const archive = await body<SalesOrderConfirmation>(await issued);
    await expect(page).toHaveURL(
      new RegExp(`kind=confirmation.*id=${archive.id}`),
    );
    await expect(
      page.getByRole("button", { name: "View PDF", exact: true }),
    ).toBeVisible();
    return archive;
  }

  const firstConfirmation = await issue();
  expect(firstConfirmation.snapshot).toMatchObject({
    orderId: rawOrder.id,
    orderRevision: 1,
    deliveryTerms: "Agreed local handover",
    recipient: { name: recipient, country: "DE" },
    lines: [
      {
        description: "Synthetic shared revision",
        quantity: "1.5",
        unitCode: "hour",
        unitNet: "120.00",
      },
    ],
    totals: { net: "180.00", tax: "34.20", gross: "214.20" },
  });
  const pdfPath = `${sales}/order-confirmations/${firstConfirmation.id}/pdf`;
  const firstPdf = await page.request.get(pdfPath);
  expect(firstPdf.ok()).toBe(true);
  const bytes = await firstPdf.body();
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(
    firstConfirmation.sha256,
  );

  await page.getByRole("link", { name: "Back to order", exact: true }).click();
  await orderRecord
    .getByRole("button", { name: "Output", exact: true })
    .click();
  await expect(
    orderRecord.getByRole("button", {
      name: "Issue order confirmation",
      exact: true,
    }),
  ).toHaveCount(0);
  await orderRecord
    .getByRole("link", { name: "Open order confirmation", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`id=${firstConfirmation.id}`));

  const { version } = await body<{ version: number }>(
    await page.request.get(orderEndpoint),
  );
  const amendment = {
    kind: "amendment",
    expectedVersion: version,
    reason: "Synthetic revised delivery agreement",
    lines: [],
    deliveryTerms: "Revised local handover",
  };
  const { approvalHash } = await body<{ approvalHash: string }>(
    await mutate(page, `${orderEndpoint}/revisions/preview`, amendment),
  );
  expect(
    await body(
      await mutate(page, `${orderEndpoint}/revisions`, {
        ...amendment,
        approvalHash,
        externalKey: randomUUID(),
        confirmed: true,
      }),
    ),
  ).toMatchObject({ revision: 2 });

  await page.getByRole("link", { name: "Back to order", exact: true }).click();
  const updated = await issue();
  expect(updated.id).not.toBe(firstConfirmation.id);
  expect(updated.number).not.toBe(firstConfirmation.number);
  expect(updated.snapshot).toMatchObject({
    orderRevision: 2,
    deliveryTerms: "Revised local handover",
  });
  expect(await (await page.request.get(pdfPath)).body()).toEqual(bytes);
  expect(writes).toEqual([
    orderPath,
    `${orderEndpoint}/confirmations`,
    `${orderEndpoint}/confirmations`,
  ]);
  await page.screenshot({
    path: testInfo.outputPath("current-order-confirmation.png"),
  });
  await page.getByRole("link", { name: "Back to order", exact: true }).click();
  await orderRecord
    .getByRole("button", { name: "Output", exact: true })
    .click();
  await orderRecord
    .getByRole("button", { name: "View confirmation history", exact: true })
    .click();
  const history = page.getByTestId("sales-order-confirmations");
  await expect(
    history.getByRole("row").filter({ hasText: updated.number }),
  ).toContainText("Current revision");
  await expect(
    history.getByRole("row").filter({ hasText: firstConfirmation.number }),
  ).toContainText("Historical revision");
});

test("reconciles an accepted offer when the conversion response is lost", async ({
  page,
}, testInfo) => {
  test.skip(before);
  const { offers, api, customerId } = fixture();
  const base = `${api}/finance/sales/offers`;
  await signIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(offers);
  const offer = await body<OfferIdentity>(
    await mutate(page, base, {
      lifecycle: "draft",
      customerId,
      externalKey: `AP08-UX22-LOST-${randomUUID().slice(0, 7)}`,
      revision: 1,
      snapshot: {
        businessType: "B2B",
        currency: "EUR",
        contentLanguage: "en",
        recipient: {
          name: "Synthetic dispatch review customer",
          address: "9 Offer Road, Berlin",
          country: "DE",
        },
        lines: [
          {
            description: "Synthetic local work",
            unit: "hour",
            quantity: 1,
            unitNet: "20.00",
            taxBasisPoints: 1900,
          },
        ],
      },
    }),
  );
  for (const transition of ["release", "accept"]) {
    await body(
      await mutate(page, `${base}/${offer.id}/${transition}`, {
        confirmed: true,
      }),
    );
  }
  await page.goto(`${offers}?quickOffer=${offer.id}`);
  const orderPath = `${base}/${offer.id}/order`;
  let committedOrderId: string | undefined;
  let submissions = 0;
  await page.route(
    (url) => url.pathname === orderPath,
    async (route) => {
      submissions++;
      const committed = await route.fetch();
      expect(committed.status(), await committed.text()).toBe(200);
      committedOrderId = (await committed.json()).id;
      await route.abort("failed");
    },
  );
  await quick(page)
    .getByRole("button", { name: "Create order", exact: true })
    .click();
  const review = page.getByRole("dialog", {
    name: "Create order",
    exact: true,
  });
  await expect(
    review.getByTestId("sales-offer-conversion-review"),
  ).toContainText("Synthetic local work");
  await expect(
    review.getByText("Document language", { exact: true }),
  ).toBeVisible();
  expect(
    await review.evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth),
  ).toBeLessThanOrEqual(1);
  await review.screenshot({
    path: testInfo.outputPath("offer-conversion-mobile.png"),
  });
  await review.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect.poll(() => committedOrderId).toBeTruthy();
  await expect(page).toHaveURL(
    new RegExp(`kind=order.*id=${committedOrderId}`),
  );
  expect(submissions).toBe(1);
  expect(
    await body(await page.request.get(`${base}/${offer.id}`)),
  ).toMatchObject({
    orderId: committedOrderId,
  });
  const result = await body(
    await page.request.get(
      `${api}/finance/sales/orders?q=${encodeURIComponent(offer.externalKey)}`,
    ),
  );
  expect(result).toMatchObject({ total: 1, items: [{ id: committedOrderId }] });

  const order = page.getByTestId("sales-order-detail");
  await order
    .getByRole("button", { name: "Follow-up documents", exact: true })
    .click();
  await order.getByRole("link", { name: /^Open source offer/ }).click();
  await expect(full(page)).toBeVisible();
  await page.getByRole("link", { name: "Back to offers", exact: true }).click();
  await expect(page.getByTestId("sales-offers-table")).toBeVisible();
});

test("applies and restores a Quick publication with native lifecycle controls at each width", async ({
  page,
}, testInfo) => {
  test.skip(mode !== "studio");
  test.setTimeout(150_000);
  const { offers, api, customerId, serviceArticleId } = fixture();
  const base = `${api}/finance/sales/offers`;
  await signIn(page);
  await page.goto(offers);
  const created = await page.request.post(base, {
    headers: origin(page),
    data: {
      lifecycle: "draft",
      customerId,
      externalKey: `AP08-SYNTHETIC-STUDIO-OFFER-${randomUUID().slice(0, 7)}`,
      revision: 1,
      snapshot: {
        businessType: "B2B",
        currency: "EUR",
        destination: { kind: "service", country: "DE" },
        recipient: {
          name: "Synthetic Studio customer with a long label",
          address: "9 Offer Road",
          country: "DE",
        },
        lines: [
          {
            articleId: serviceArticleId,
            description: "Synthetic local work",
            quantity: 1,
            unit: "hour",
            unitNet: "20.00",
            taxBasisPoints: 1900,
          },
        ],
      },
    },
  });
  expect(created.status(), await created.text()).toBe(200);
  const offer = (await created.json()) as OfferIdentity;
  const endpoint = `${api}/studio/views/sales.offer.quick`;
  const current = await page.request.get(endpoint);
  expect(current.status()).toBe(200);
  const { revision } = (await current.json()) as { revision: number };
  const layout = salesOfferQuickStandardLayout("en");
  const label = "Published quote customer";
  const placement = [...walkStudioNodes(layout.nodes)].find(
    ({ node }) =>
      node.kind === "field" &&
      node.fieldId === salesOfferStudioFieldIds.customerName,
  )?.node;
  if (!placement || placement.kind !== "field")
    throw new Error("Missing registered Offer customer field");
  placement.label = label;
  const draft = await page.request.put(`${endpoint}/draft`, {
    headers: origin(page),
    data: { expectedRevision: revision, layout },
  });
  expect(draft.status(), await draft.text()).toBe(200);
  const published = await page.request.post(`${endpoint}/publish`, {
    headers: origin(page),
    data: { expectedRevision: (await draft.json()).revision },
  });
  expect(published.status(), await published.text()).toBe(200);
  const listWithSelection = `${offers}?quickOffer=${offer.id}`;
  try {
    await page.goto(listWithSelection);
    await expect(quick(page).getByText(label, { exact: true })).toBeVisible();
    for (const width of [320, 390, 760, 761, 2560]) {
      await page.setViewportSize({ width, height: 960 });
      await expect(
        quick(page).getByRole("button", { name: "Release offer", exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width + 1);
      if (width === 390 || width === 2560)
        await page.screenshot({
          path: testInfo.outputPath(`offer-quick-${width}.png`),
          animations: "disabled",
        });
    }
    const unchanged = await page.request.get(`${base}/${offer.id}`);
    expect(await unchanged.json()).toMatchObject({
      status: "draft",
      orderId: null,
    });
  } finally {
    const restored = await page.request.post(`${endpoint}/restore-standard`, {
      headers: origin(page),
      data: { expectedRevision: (await published.json()).revision },
    });
    expect(restored.status(), await restored.text()).toBe(200);
  }
  await page.goto(listWithSelection);
  await expect(
    quick(page).getByRole("button", { name: "Release offer", exact: true }),
  ).toBeVisible();
  await expect(quick(page).getByText(label, { exact: true })).toHaveCount(0);

  const tableEndpoint = `${api}/studio/tables/sales.offers`;
  const table = page.getByTestId("sales-offers-table");
  const tableRevision = await page.request.get(tableEndpoint);
  expect(tableRevision.status()).toBe(200);
  const baseLayout = salesOfferListTable.standardLayout;
  const tableDraft = await page.request.put(`${tableEndpoint}/draft`, {
    headers: origin(page),
    data: {
      expectedRevision: (await tableRevision.json()).revision,
      name: "Synthetic Offers publication",
      layout: {
        ...baseLayout,
        columns: baseLayout.columns.map((column) =>
          column.id === "validThrough" ? { ...column, visible: false } : column,
        ),
      },
    },
  });
  expect(tableDraft.status(), await tableDraft.text()).toBe(200);
  const tablePublished = await page.request.post(`${tableEndpoint}/publish`, {
    headers: origin(page),
    data: { expectedRevision: (await tableDraft.json()).revision },
  });
  expect(tablePublished.status(), await tablePublished.text()).toBe(200);
  try {
    await page.goto(offers);
    await expect(
      table.getByRole("columnheader", { name: "Offer", exact: true }),
    ).toBeVisible();
    await expect(
      table.getByRole("columnheader", { name: "Valid through", exact: true }),
    ).toHaveCount(0);
  } finally {
    const restored = await page.request.post(
      `${tableEndpoint}/restore-standard`,
      {
        headers: origin(page),
        data: { expectedRevision: (await tablePublished.json()).revision },
      },
    );
    expect(restored.status(), await restored.text()).toBe(200);
  }
  await page.goto(offers);
  await expect(
    table.getByRole("columnheader", { name: "Valid through", exact: true }),
  ).toBeVisible();
  const profiles = `${api}/studio/profiles`;
  const createdProfile = await page.request.post(profiles, {
    headers: origin(page),
    data: {
      document: {
        schemaVersion: 1,
        name: "Synthetic Offer Editor Profile",
        selectable: true,
        views: [
          {
            viewKey: "sales.offer.detail",
            kind: "form",
            source: "configuration",
            configuration: salesOfferDraftStandardLayout("en"),
          },
        ],
      },
    },
  });
  expect(createdProfile.status(), await createdProfile.text()).toBe(200);
  const profile = (await createdProfile.json()) as {
    id: string;
    revision: number;
  };
  const publishProfile = await page.request.post(
    `${profiles}/${profile.id}/publish`,
    {
      headers: origin(page),
      data: { expectedRevision: profile.revision },
    },
  );
  expect(publishProfile.status(), await publishProfile.text()).toBe(200);
  try {
    await page.goto(listWithSelection);
    await quick(page)
      .getByRole("link", { name: "Open offer", exact: true })
      .click();
    await expect(form(page)).toBeVisible();
    await form(page)
      .getByLabel("Net unit price", { exact: true })
      .fill("25.00");
    await form(page)
      .getByRole("button", { name: "More actions", exact: true })
      .click();
    await form(page)
      .getByRole("button", { name: "Layout profile", exact: true })
      .click();
    const picker = page.getByRole("dialog", {
      name: "Layout profile",
      exact: true,
    });
    await picker
      .getByLabel("Available profiles", { exact: true })
      .selectOption(profile.id);
    await picker
      .getByRole("button", { name: "Apply profile", exact: true })
      .click();
    const saving = postResponse(page, base);
    await page
      .getByRole("dialog", { name: "Unsaved changes" })
      .getByRole("button", { name: "Save and continue", exact: true })
      .click();
    const saved = await saving;
    expect(saved.status(), await saved.text()).toBe(200);
    const next = (await saved.json()) as OfferIdentity;
    await expect
      .poll(() => new URL(page.url()).searchParams.get("id"))
      .toBe(next.id);
    await expect(
      form(page).getByText("Revision 2", { exact: true }),
    ).toBeVisible();
  } finally {
    const archived = await page.request.post(
      `${profiles}/${profile.id}/archive`,
      {
        headers: origin(page),
        data: { expectedRevision: (await publishProfile.json()).revision },
      },
    );
    expect(archived.status(), await archived.text()).toBe(200);
  }
});

test("restores filters and focus and converts a two-position offer once", async ({ page }) => {
  const { offers, api, customerId, serviceArticleId } = fixture();
  const base = `${api}/finance/sales/offers`;
  const reference = `ODS-OFFER-${randomUUID().slice(0, 8)}`;
  const lines = [
    { id: randomUUID(), quantity: 2, unitNet: "30.00", discountBasisPoints: 0 },
    { id: randomUUID(), quantity: 1, unitNet: "20.00", discountBasisPoints: 1000 },
  ].map((line, index) => ({
    ...line,
    articleId: serviceArticleId,
    description: `Synthetic offer position ${index + 1}`,
    unit: "hour",
    taxBasisPoints: 1900,
  }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const saved = await body<OfferIdentity>(
    await mutate(page, base, {
      customerId,
      externalKey: reference,
      lifecycle: "draft",
      revision: 1,
      validThrough: new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10),
      snapshot: {
        businessType: "B2B",
        currency: "EUR",
        destination: { kind: "service", country: "DE" },
        recipient: {
          name: "Synthetic filtered offer customer",
          address: "9 Offer Road, Berlin",
          country: "DE",
        },
        lines,
      },
    }),
  );

  await page.goto(offers);
  const filters = page.getByRole("group", { name: "Offer filters", exact: true });
  const search = filters.getByRole("searchbox", { name: "Search offers" });
  await search.fill(reference);
  await search.press("Enter");
  await filters.getByRole("button", { name: /^Drafts\b/ }).click();
  const listing = page.getByTestId("sales-offers-table");
  const link = listing.getByRole("link", { name: reference, exact: true });
  await expect(link).toBeVisible();
  await page.setViewportSize({ width: 1020, height: 900 });
  await expect(
    filters.getByRole("combobox", { name: "Offer status", exact: true }),
  ).toHaveValue("draft");
  await page.setViewportSize({ width: 1021, height: 900 });
  await expect(filters.getByRole("button", { name: /^Drafts\b/ })).toHaveAttribute(
    "aria-pressed", "true",
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await link.press("Enter");

  // The full editor can return through the saved list context.
  await page.getByRole("link", { name: "Back to offers", exact: true }).click();
  await expect(search).toHaveValue(reference);
  await expect(link).toBeFocused();
  await filters.getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(filters.getByRole("button", { name: /^All offers\b/ })).toHaveAttribute(
    "aria-pressed", "true",
  );

  const route = `${offers.replace(/\/offers$/, "/record")}?kind=offer&id=${saved.id}`;
  await body(await mutate(page, `${base}/${saved.id}/release`, { confirmed: true }));
  await page.goto(route);
  await action(page, full(page), "Record acceptance", `${base}/${saved.id}/accept`);
  await full(page).getByRole("button", { name: "Create order", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create order", exact: true });
  const review = dialog.getByTestId("sales-offer-conversion-review");
  await expect(
    review.getByRole("table", { name: "Offer line items", exact: true }),
  ).toBeVisible();
  await expect(
    review.getByRole("columnheader", { name: "Discount", exact: true }),
  ).toBeVisible();
  await expect(review).toContainText("92.82 EUR");

  const conversion = `${base}/${saved.id}/order`;
  const converted = postResponse(page, conversion);
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  const order = await body<{ id: string; lines: unknown[] }>(await converted);
  expect(order.lines).toMatchObject([
    { sourceOfferLineId: lines[0]!.id, unitNet: "30.00", quantity: 2 },
    { sourceOfferLineId: lines[1]!.id, unitNet: "18.00", quantity: 1, taxBasisPoints: 1900 },
  ]);
  expect(await body(await mutate(page, conversion, {}))).toMatchObject({ id: order.id });
});
