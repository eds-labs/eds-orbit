import {
  revealDraftBillingAddress,
  revealDraftPositions,
} from "./ap08-order-workspace-helpers";
import { chooseSalesCustomer } from "./ap08-search-helpers";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import {
  salesOfferDraftStandardLayout,
  salesOfferTotalsId,
} from "../../../packages/studio/src/sales-offer-editor";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 Sales fixture");

function fixture() {
  const { positionProjectId, positions } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as {
    positionProjectId: string;
    positions: { customerId: string; itemId: string; serviceArticleId: string };
  };
  const root = `/p/${positionProjectId}/sales`;
  const api = `/api/projects/${positionProjectId}`;
  return { root, api, base: `${api}/finance/sales`, ...positions };
}

function rows(page: Page) {
  return page
    .getByTestId("sales-position-editor")
    .locator("[data-position-row]");
}

function responseTo(page: Page, path: string, method: "POST" | "PATCH") {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === method,
  );
}

async function totals(page: Page, expected: Record<string, string>) {
  for (const [key, amount] of Object.entries(expected)) {
    await expect(page.getByTestId(`sales-total-${key}`)).toHaveText(
      `${amount} EUR`,
    );
  }
}

async function openOffer(page: Page) {
  const { root } = fixture();
  await page.goto(`${root}?erpView=sales-operations`);
  await page.getByText("Create offer", { exact: true }).press("Enter");
  return page.getByRole("form", { name: "offer", exact: true });
}

test("records a telephone order using the keyboard and saves exact totals and variants", async ({
  page,
}, testInfo) => {
  const { root, base, customerId, itemId } = fixture();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto(`${root}/orders`);
  await page
    .getByRole("link", { name: "New order", exact: true })
    .press("Enter");
  const editor = page.getByTestId("sales-order-draft");
  if (mode !== "studio") {
    await expect(
      editor.getByRole("link", { name: "Edit layout", exact: true }),
    ).toHaveCount(0);
  }
  const customer = editor.getByRole("combobox", {
    name: "Customer",
    exact: true,
  });
  await customer.pressSequentially("AP08 Position");
  await expect(
    page.locator(`[role="option"][data-choice-id="customer:${customerId}"]`),
  ).toBeVisible();
  await customer.press("ArrowDown");
  await customer.press("Enter");
  await expect(customer).toHaveValue(/AP08 Position Customer/);
  await revealDraftBillingAddress(editor);
  for (const [label, value] of [
    ["Street", "Keyboard Plaza"],
    ["Postal code", "10115"],
    ["City", "Berlin"],
    ["Country code", "DE"],
  ]) {
    await editor.getByLabel(label!, { exact: true }).pressSequentially(value!);
  }
  await revealDraftPositions(page);
  const first = rows(page).nth(0);
  const description = first.getByLabel("Description", { exact: true });
  const search = first.getByRole("combobox", { name: "Item or service" });
  await description.press("F2");
  const intake = editor.getByRole("combobox", { name: "Search and add item" });
  await expect(intake).toBeFocused();
  await intake.press("Escape");
  await search.press("F2");
  await expect(search).toBeFocused();
  await search.pressSequentially("AP08-GRID");
  await expect(
    page.getByRole("option", { name: /AP08-GRID · Synthetic grid kit/ }),
  ).toBeVisible();
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(search).toHaveValue("AP08-GRID");
  await expect(description).toHaveValue("Synthetic grid kit");
  await openPositionDetails(first);
  await first
    .getByRole("button", { name: "Choose stock position", exact: true })
    .click();
  const positions = first.getByRole("combobox", {
    name: "Stock position",
    exact: true,
  });
  const hamburg = positions.getByRole("option", {
    name: /AP08 Hamburg · Available: 0/,
  });
  await expect(hamburg).toHaveCount(1);
  const hamburgId = (await hamburg.getAttribute("value"))!;
  await positions.selectOption(hamburgId);
  await expect(positions).toHaveValue(hamburgId);
  await positions.selectOption(`stock:${itemId}`);
  await expect(positions).toHaveValue(`stock:${itemId}`);
  await expect(first.getByLabel("Unit", { exact: true })).toHaveValue("piece");
  const quantity = first.getByLabel("Quantity", { exact: true });
  const price = first.getByLabel("Net unit price", { exact: true });
  const discount = first.getByLabel("Discount (%)", { exact: true });
  const tax = first.getByLabel("Tax rate (%)", { exact: true });
  await quantity.press("ControlOrMeta+a");
  await page.keyboard.type("3");
  await quantity.press("Enter");
  await expect(price).toBeFocused();
  await page.keyboard.type("12.00");
  await price.press("Enter");
  await expect(discount).toBeFocused();
  await page.keyboard.type("12.5");
  await openPositionDetails(positionLine(editor));
  await expect(
    first.getByText("Stock location", { exact: true }),
  ).toBeVisible();
  await expect(first.getByText("AP08 Berlin", { exact: true })).toBeVisible();
  await expect(tax).toHaveValue("19");
  await expect(tax).not.toBeEditable();
  await editor.getByRole("button", { name: "Duplicate line 1" }).press("Enter");
  const second = rows(page).nth(1);
  await expect(second.getByLabel("Quantity", { exact: true })).toBeFocused();
  await second.getByLabel("Quantity", { exact: true }).press("Alt+ArrowUp");
  await expect(quantity).toBeFocused();
  const ids = await rows(page).evaluateAll((lines) =>
    lines.map((line) => (line as HTMLElement).dataset.positionRow),
  );
  expect(new Set(ids).size).toBe(2);

  const gross = page.getByTestId("sales-total-gross");
  await totals(page, {
    discount: "9.00",
    net: "63.00",
    tax: "11.96",
    gross: "74.96",
  });
  await quantity.press("ControlOrMeta+a");
  await page.keyboard.type("0");
  await tax.focus();
  await expect(
    first.getByText(
      "Enter a positive quantity up to 1,000,000 with at most six decimal places.",
    ),
  ).toBeVisible();
  await editor
    .getByRole("button", { name: "Save draft", exact: true })
    .press("Enter");
  await expect(quantity).toBeFocused();
  await expect(price).toHaveValue("12.00");
  await quantity.press("ControlOrMeta+a");
  await page.keyboard.type("3");

  await discount.press("ControlOrMeta+a");
  await page.keyboard.type("100");
  await expect(
    page.getByTestId("sales-document-totals").getByRole("status"),
  ).toHaveText(
    "Reduce the discount. The discounted net unit price must remain positive.",
  );
  await discount.press("ControlOrMeta+a");
  await page.keyboard.type("12.5");

  await price.press("ControlOrMeta+a");
  await page.keyboard.type("0");
  await tax.focus();
  await expect(gross).toHaveCount(0);
  await page
    .getByRole("button", { name: "Save draft", exact: true })
    .press("Enter");
  await expect(price).toBeFocused();
  await expect(quantity).toHaveValue("3");
  await price.press("ControlOrMeta+a");
  await page.keyboard.type("12.00");
  await expect(gross).toHaveText("74.96 EUR");
  if (mode === "studio")
    await page.screenshot({ path: testInfo.outputPath("order-positions.png") });

  const creation = responseTo(page, `${base}/order-drafts`, "POST");
  await editor
    .getByRole("button", { name: "Save draft", exact: true })
    .press("Enter");
  const response = await creation;
  expect(response.status()).toBe(200);
  const saved = (await response.json()) as SalesOrderDraftView;
  expect(saved.lines.map(({ id }) => id)).toEqual(ids);
  expect(saved.lines).toEqual(
    ids.map((id) =>
      expect.objectContaining({
        id,
        itemId,
        unit: "piece",
        quantity: 3,
        unitNet: "12.00",
        discountBasisPoints: 1250,
        taxBasisPoints: 1900,
        priceSource: "manual",
      }),
    ),
  );
  expect(saved.amounts.totals).toEqual({
    discount: "9.00",
    net: "63.00",
    tax: "11.96",
    gross: "74.96",
  });
  await expect(editor).toBeVisible();
  await revealDraftPositions(page);
  await expect(discount).toHaveValue("12.5");
  await discount.press("ControlOrMeta+a");
  await discount.press("Backspace");
  await totals(page, {
    discount: "4.50",
    net: "67.50",
    tax: "12.82",
    gross: "80.32",
  });
  const patch = responseTo(page, `${base}/order-drafts/${saved.id}`, "PATCH");
  await editor
    .getByRole("button", { name: "Save draft", exact: true })
    .press("Enter");
  const revised = await patch;
  expect(revised.status()).toBe(200);
  expect(await revised.json()).toMatchObject({
    version: 2,
    lines: [
      { id: ids[0], discountBasisPoints: 0 },
      { id: ids[1], discountBasisPoints: 1250 },
    ],
    amounts: { totals: { gross: "80.32", discount: "4.50" } },
  });
  await expect(discount).toHaveValue("0");
  await discount.press("ControlOrMeta+a");
  await discount.press("Backspace");
  await editor
    .getByRole("button", { name: "Save draft", exact: true })
    .press("Enter");
  await expect(editor.getByText("Draft saved.", { exact: true })).toBeVisible();
  const unchanged = await page.request.get(`${base}/order-drafts/${saved.id}`);
  expect(unchanged.status()).toBe(200);
  expect(await unchanged.json()).toMatchObject({ version: 2 });
});

test("uses the same position terms in an offer and its next revision", async ({
  page,
}) => {
  const { root, base, customerId, serviceArticleId } = fixture();
  await signIn(page);
  const form = await openOffer(page);
  if (mode !== "studio") {
    await expect(
      form.getByRole("link", { name: "Edit layout", exact: true }),
    ).toHaveCount(0);
  }
  const recipient = `Synthetic Offer ${randomUUID().slice(0, 8)}`;
  await chooseSalesCustomer(
    form.getByRole("combobox", { name: "Customer", exact: true }),
    customerId,
  );
  await form.getByLabel("Recipient name", { exact: true }).fill(recipient);
  await form
    .getByLabel("Billing address", { exact: true })
    .fill("1 Example Road, Berlin");
  await form.getByLabel("Country code", { exact: true }).fill("DE");
  await form
    .getByRole("combobox", { name: "Fulfilment method", exact: true })
    .selectOption("service");
  await form
    .getByLabel("Destination country (ISO code)", { exact: true })
    .fill("DE");
  const line = form.getByRole("group", { name: "Line 1", exact: true });
  await line
    .getByRole("combobox", { name: "Item or service" })
    .fill("AP08-SERVICE-TAX");
  await page
    .locator(`[role="option"][data-choice-id="article:${serviceArticleId}"]`)
    .click();
  await openPositionDetails(line);
  await line
    .getByLabel("Service / description", { exact: true })
    .fill("AP08 manual quoted service");
  await line.getByLabel("Quantity", { exact: true }).fill("3");
  await line.getByLabel("Net unit price", { exact: true }).fill("12.00");
  await line.getByLabel("Discount (%)", { exact: true }).fill("12.5");
  await openPositionDetails(line);
  await expect(line.getByLabel("Tax rate (%)", { exact: true })).toHaveValue("19");
  await totals(page, {
    discount: "4.50",
    net: "31.50",
    tax: "5.98",
    gross: "37.48",
  });
  const id = await rows(page).first().getAttribute("data-position-row");
  const create = responseTo(page, `${base}/offers`, "POST");
  await form
    .getByRole("button", { name: "Save offer", exact: true })
    .press("Enter");
  const created = await create;
  expect(created.status()).toBe(200);
  expect(await created.json()).toMatchObject({
    snapshot: {
      lines: [
        {
          id,
          unitNet: "12.00",
          effectiveUnitNet: "10.50",
          discountBasisPoints: 1250,
        },
      ],
    },
  });

  const saved = await created.json();
  await page.goto(`${root}/record?kind=offer&id=${saved.id}`);
  const release = responseTo(page, `${base}/offers/${saved.id}/release`, "POST");
  await page.getByRole("button", { name: "Release offer", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Release offer", exact: true })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  const released = await release;
  expect(released.status(), await released.text()).toBe(200);
  await page.goto(`${root}/record?kind=offer&id=${saved.id}&mode=edit`);
  const revision = page.getByRole("form", {
    name: "Edit offer draft",
    exact: true,
  });
  await expect(revision.locator("[data-position-row]")).toHaveAttribute(
    "data-position-row",
    id!,
  );
  const discount = revision.getByLabel("Discount (%)", { exact: true });
  await expect(discount).toHaveValue("12.5");
  await discount.fill("");
  await expect(revision.getByTestId("sales-total-gross")).toHaveText(
    "42.84 EUR",
  );
  const submit = revision.getByRole("button", {
    name: /^(Save draft|Save new offer revision)$/,
  });
  await expect(submit).toBeEnabled();
  const invalidFields = await revision.evaluate((element) =>
    Array.from(
      element.querySelectorAll("input:invalid, select:invalid, textarea:invalid"),
      (field) => field.getAttribute("name") ?? field.getAttribute("aria-label"),
    ),
  );
  expect(invalidFields).toEqual([]);
  const save = responseTo(page, `${base}/offers`, "POST");
  await submit.click();
  const updated = await save;
  expect(updated.status()).toBe(200);
  expect(await updated.json()).toMatchObject({
    revision: 2,
    snapshot: { lines: [{ id, unitNet: "12.00", discountBasisPoints: 0 }] },
  });
});

test("places the native offer grid using a published Studio layout and restores the standard", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  const form = await openOffer(page);
  const { api } = fixture();
  const view = `${api}/studio/views/sales.offer.detail`;
  const standard = await page.request.get(view);
  expect(standard.status()).toBe(200);
  const { revision } = (await standard.json()) as { revision: number };
  const origin = new URL(page.url()).origin;
  const layout = salesOfferDraftStandardLayout("en");
  layout.nodes = layout.nodes.filter(
    (node) =>
      node.kind !== "registered" || node.componentId !== salesOfferTotalsId,
  );
  const draft = await page.request.put(`${view}/draft`, {
    headers: { origin },
    data: { expectedRevision: revision, layout },
  });
  expect(draft.status()).toBe(200);
  const publish = await page.request.post(`${view}/publish`, {
    headers: { origin },
    data: {
      expectedRevision: ((await draft.json()) as { revision: number }).revision,
    },
  });
  expect(publish.status()).toBe(200);
  try {
    await openOffer(page);
    await expect(
      form.getByRole("link", { name: "Edit layout", exact: true }),
    ).toBeVisible();
    await expect(form.getByTestId("sales-position-editor")).toBeVisible();
    await expect(form.getByTestId("sales-document-totals")).toHaveCount(0);
  } finally {
    const restored = await page.request.post(`${view}/restore-standard`, {
      headers: { origin },
      data: {
        expectedRevision: ((await publish.json()) as { revision: number })
          .revision,
      },
    });
    expect(restored.status()).toBe(200);
  }
  await openOffer(page);
  await expect(form.getByTestId("sales-document-totals")).toBeVisible();

  const profiles = `${api}/studio/profiles`;
  const starter = await page.request.post(profiles, {
    headers: { origin },
    data: {
      document: {
        schemaVersion: 1,
        name: "Synthetic offer lines profile",
        selectable: true,
        views: [
          {
            viewKey: "sales.offer.detail",
            kind: "form",
            source: "configuration",
            configuration: layout,
          },
        ],
      },
    },
  });
  expect(starter.status()).toBe(200);
  const profile = (await starter.json()) as { id: string; revision: number };
  const publishProfile = await page.request.post(
    `${profiles}/${profile.id}/publish`,
    {
      headers: { origin },
      data: { expectedRevision: profile.revision },
    },
  );
  expect(publishProfile.status()).toBe(200);
  try {
    const description = form.getByLabel("Service / description", {
      exact: true,
    });
    await description.fill("Keep during offer profile selection");
    await form
      .getByRole("button", { name: "Layout profile", exact: true })
      .click();
    const picker = page.getByRole("dialog", {
      name: "Layout profile",
      exact: true,
    });
    await picker
      .getByLabel("Available profiles", { exact: true })
      .selectOption(profile.id);
    await expect(
      picker.getByRole("button", { name: "Close dialog" }),
    ).toHaveAttribute("type", "button");
    const apply = picker.getByRole("button", {
      name: "Apply profile",
      exact: true,
    });
    const transition = page.getByRole("dialog", { name: "Unsaved changes" });
    await apply.click();
    await transition
      .getByRole("button", { name: "Keep editing", exact: true })
      .click();
    await expect(description).toHaveValue(
      "Keep during offer profile selection",
    );
    await expect(form.getByTestId("sales-document-totals")).toBeVisible();
    await apply.click();
    await transition
      .getByRole("button", { name: "Discard", exact: true })
      .click();
    await expect(description).toHaveValue("");
    await expect(form.getByTestId("sales-document-totals")).toHaveCount(0);

    await form
      .getByRole("button", { name: "Layout profile", exact: true })
      .click();
    await picker
      .getByLabel("Available profiles", { exact: true })
      .selectOption("");
    await apply.click();
    await expect(picker).toHaveCount(0);
    await expect(transition).toHaveCount(0);
    await expect(form.getByTestId("sales-document-totals")).toBeVisible();
  } finally {
    const archived = await page.request.post(
      `${profiles}/${profile.id}/archive`,
      {
        headers: { origin },
        data: {
          expectedRevision: (
            (await publishProfile.json()) as { revision: number }
          ).revision,
        },
      },
    );
    expect(archived.status()).toBe(200);
  }
});

for (const scenario of [
  {
    count: 20,
    initial: {
      discount: "60.00",
      net: "540.00",
      tax: "102.60",
      gross: "642.60",
    },
    changed: {
      discount: "62.00",
      net: "558.00",
      tax: "106.02",
      gross: "664.02",
    },
  },
  {
    count: 50,
    initial: {
      discount: "150.00",
      net: "1350.00",
      tax: "256.50",
      gross: "1606.50",
    },
    changed: {
      discount: "152.00",
      net: "1368.00",
      tax: "259.92",
      gross: "1627.92",
    },
  },
]) {
  const { count, initial, changed } = scenario;
  test(`edits and reopens ${count} persisted positions with exact totals`, async ({
    page,
  }, testInfo) => {
    const { root, base, customerId, serviceArticleId } = fixture();
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page);
    const origin = new URL(page.url()).origin;
    const endpoint = `${base}/order-drafts`;
    const lines = Array.from({ length: count }, (_, index) => ({
      id: randomUUID(),
      description: `Synthetic on-site service ${index + 1}`,
      articleId: serviceArticleId,
      quantity: "1.5",
      unit: "hour",
      unitNet: "20.00",
      discountBasisPoints: 1000,
      taxBasisPoints: 1900,
    }));
    const response = await page.request.post(endpoint, {
      headers: { origin },
      data: {
        id: randomUUID(),
        customerId,
        currency: "EUR",
        address: {
          street: "Synthetic matrix lane",
          postalCode: "10115",
          city: "Berlin",
          countryCode: "DE",
        },
        lines,
      },
    });
    expect(response.status(), await response.text()).toBe(200);
    const saved = (await response.json()) as SalesOrderDraftView;
    expect(saved.amounts.totals).toEqual(initial);

    const editor = page.getByTestId("sales-order-draft");
    const matrix = editor.getByTestId("sales-position-editor");
    const open = async () => {
      await page.goto(`${root}/record?kind=order&mode=edit&id=${saved.id}`);
      await revealDraftPositions(page);
      await expect(rows(page)).toHaveCount(count);
    };
    await open();
    const columns = matrix.locator("[data-position-columns]");
    await expect(columns).toBeVisible();
    await totals(page, initial);
    const last = positionLine(editor, count);
    const add = matrix.getByRole("button", { name: "Add manual line", exact: true });
    const quantity = last.getByLabel("Quantity", { exact: true });
    const unit = last.getByLabel("Unit", { exact: true });
    const tax = last.getByLabel("Tax rate (%)", { exact: true });
    const options = last.locator("[data-position-details-toggle]");
    // The full-size editor keeps the action and totals available at the last row.
    await quantity.scrollIntoViewIfNeeded();
    await expect(add).toBeInViewport();
    const toolbarTotals = matrix.locator("[data-position-summary]");
    await expect(toolbarTotals).toBeInViewport();
    await expect(toolbarTotals).toContainText(`${initial.gross} EUR`);
    await expect(tax).toBeHidden();
    await expect(last.locator("[data-position-net]")).toContainText("27.00");
    await quantity.press("Tab");
    await expect(unit).toBeFocused();
    await quantity.fill("2.5");
    await totals(page, changed);
    await expect(last.locator("[data-position-net]")).toContainText("45.00");

    if (count === 50) {
      await openPositionDetails(last);
      await expect(tax).toHaveValue("19");
      await expect(tax).not.toBeEditable();
      await options.click();
      await expect(tax).toBeHidden();
      await quantity.fill("0");
      await editor
        .getByRole("button", { name: "Save draft", exact: true })
        .click();
      await expect(quantity).toBeFocused();
      await expect(quantity).toHaveValue("0");
      await page.screenshot({
        path: testInfo.outputPath("direct-order-invalid-quantity.png"),
        animations: "disabled",
      });
      const unchanged = await page.request.get(`${endpoint}/${saved.id}`);
      expect(unchanged.status()).toBe(200);
      expect(await unchanged.json()).toMatchObject({
        version: 1,
        lines: saved.lines,
      });
      await quantity.fill("2.5");
    }

    await add.press("Enter");
    await expect(rows(page)).toHaveCount(count + 1);
    const extra = positionLine(editor, count + 1);
    await expect(
      extra.getByLabel("Description", { exact: true }),
    ).toBeFocused();
    await openPositionDetails(extra);
    await extra
      .getByRole("button", { name: `Remove line ${count + 1}` })
      .click();
    await expect(rows(page)).toHaveCount(count);
    await expect(quantity).toBeFocused();

    await totals(page, changed);
    const patch = responseTo(page, `${endpoint}/${saved.id}`, "PATCH");
    await editor
      .getByRole("button", { name: "Save draft", exact: true })
      .click();
    const result = await patch;
    expect(result.status(), await result.text()).toBe(200);
    const persisted = (await result.json()) as SalesOrderDraftView;
    const expectedLines = lines.map((line, index) =>
      index === count - 1 ? { ...line, quantity: "2.5" } : line,
    );
    expect(persisted).toMatchObject({
      version: 2,
      amounts: { totals: changed },
      lines: expectedLines,
    });

    await open();
    await expect(quantity).toHaveValue("2.5");
    await totals(page, changed);
    const reread = await page.request.get(`${endpoint}/${saved.id}`);
    expect(reread.status()).toBe(200);
    expect(await reread.json()).toEqual(persisted);

    if (count === 50) {
      await page.screenshot({
        path: testInfo.outputPath("direct-order-50-full-editor.png"),
        animations: "disabled",
      });
      await page.goto(`${root}/orders`);
      const search = page.getByRole("searchbox", { name: "Search orders" });
      await search.fill(saved.reference);
      await search.press("Enter");
      const row = page.getByTestId("sales-orders-table").getByRole("button", {
        name: saved.draftReference,
        exact: true,
      });
      await row.press("Enter");
      await expect(row).toHaveAttribute("aria-current", "true");
      const quick = page.getByRole("region", {
        name: "Order quick view",
        exact: true,
      });
      await expect(quick.getByTestId("sales-document-header")).toContainText(
        saved.draftReference!,
      );
      await expect(
        quick.getByRole("tab", { name: "Line items", exact: true }),
      ).toHaveAttribute("aria-selected", "true");
      await expect(
        quick.getByText("Synthetic on-site service 50", { exact: true }),
      ).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath("direct-order-50-quick.png"),
        animations: "disabled",
      });
      await quick
        .getByRole("link", { name: "Open order", exact: true })
        .click();
      await expect(
        editor.getByRole("heading", {
          name: saved.draftReference,
          exact: true,
        }),
      ).toBeFocused();
      await revealDraftPositions(page);
      await expect(
        positionLine(editor, count).getByLabel("Description", { exact: true }),
      ).toHaveValue("Synthetic on-site service 50");
      await expect(
        positionLine(editor, count).getByLabel("Quantity", { exact: true }),
      ).toHaveValue("2.5");
      await page
        .getByRole("link", { name: "Back to orders", exact: true })
        .press("Enter");
      await expect(row).toBeFocused();
      await expect(search).toHaveValue(saved.reference);
      await expect(quick).toContainText(saved.draftReference!);
      const afterNavigation = await page.request.get(`${endpoint}/${saved.id}`);
      expect(afterNavigation.status()).toBe(200);
      expect(await afterNavigation.json()).toEqual(persisted);

      await open();
    }

    for (const width of count === 50 ? [2560, 760, 390, 320] : [1440]) {
      await page.setViewportSize({ width, height: 900 });
      if (width > 760) await expect(columns).toBeVisible();
      else await expect(columns).toBeHidden();
      await quantity.scrollIntoViewIfNeeded();
      await expect(quantity).toBeInViewport();
      if (width <= 760) await add.scrollIntoViewIfNeeded();
      await expect(add).toBeInViewport();
      await openPositionDetails(last);
      await expect(tax).toHaveValue("19");
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
      if (width === 390 || width === 1440) {
        await page.screenshot({
          path: testInfo.outputPath(`positions-${count}-${width}.png`),
          animations: "disabled",
        });
      }
      await options.click();
    }
  });
}
