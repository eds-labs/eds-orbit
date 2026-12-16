import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import {
  salesOfferDraftStandardLayout,
  salesOfferTotalsId,
} from "../../../packages/studio/src/sales-offer-editor";
import { revealDocumentActions } from "./ap08-header-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 Sales fixture");

function fixture() {
  const { positionProjectId, positions } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as {
    positionProjectId: string;
    positions: { customerId: string; itemId: string };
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
  await expect(customer.locator(`[value="${customerId}"]`)).toBeAttached();
  await customer.pressSequentially("AP08 Position");
  await expect(customer).toHaveValue(customerId);
  for (const [label, value] of [
    ["Street", "Keyboard Plaza"],
    ["Postal code", "10115"],
    ["City", "Berlin"],
    ["Country code", "DE"],
  ]) {
    await editor.getByLabel(label!, { exact: true }).pressSequentially(value!);
  }
  await page
    .getByRole("navigation", { name: "Layout sections" })
    .getByRole("button", { name: "Line items", exact: true })
    .press("Enter");
  const first = rows(page).nth(0);
  const description = first.getByLabel("Description", { exact: true });
  const search = first.getByRole("searchbox", { name: "Search items" });
  await expect(search).toBeVisible();
  await description.press("F2");
  await expect(search).toBeFocused();
  await search.pressSequentially("Blue grid");
  await expect(search).toHaveValue("Blue grid");
  // The searchable editor mounts before the project catalog has loaded.
  await expect(
    first.getByRole("option", { name: /Blue grid kit/ }),
  ).toBeAttached();
  await search.press("Enter");
  await expect(
    first.getByRole("combobox", { name: "Item or service" }),
  ).toHaveValue(`stock:${itemId}`);
  await expect(first.getByLabel("Unit", { exact: true })).toHaveValue("piece");
  const quantity = first.getByLabel("Quantity", { exact: true });
  const price = first.getByLabel("Net unit price", { exact: true });
  const discount = first.getByLabel("Discount (%)", { exact: true });
  const tax = first.getByLabel("Tax rate (%)", { exact: true });
  await quantity.press("ControlOrMeta+a");
  await page.keyboard.type("3");
  await quantity.press("Enter");
  const unit = first.getByLabel("Unit", { exact: true });
  await expect(unit).toBeFocused();
  await unit.press("Enter");
  await expect(price).toBeFocused();
  await page.keyboard.type("12.00");
  await price.press("Enter");
  await expect(discount).toBeFocused();
  await page.keyboard.type("12.5");
  await tax.press("ControlOrMeta+a");
  await page.keyboard.type("19");
  await editor.getByRole("button", { name: "Duplicate line 1" }).press("Enter");
  const second = rows(page).nth(1);
  await expect(second.getByLabel("Description", { exact: true })).toBeFocused();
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
  await revealDocumentActions(page);
  await page
    .getByRole("link", { name: "Edit draft", exact: true })
    .press("Enter");
  await expect(editor).toBeVisible();
  await page
    .getByRole("navigation", { name: "Layout sections" })
    .getByRole("button", { name: "Line items", exact: true })
    .press("Enter");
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
  const { base } = fixture();
  await signIn(page);
  const form = await openOffer(page);
  if (mode !== "studio") {
    await expect(
      form.getByRole("link", { name: "Edit layout", exact: true }),
    ).toHaveCount(0);
  }
  const recipient = `Synthetic Offer ${randomUUID().slice(0, 8)}`;
  await form
    .getByRole("combobox", { name: "Customer", exact: true })
    .selectOption({ label: "AP08 Position Customer" });
  await form.getByLabel("Recipient name", { exact: true }).fill(recipient);
  await form
    .getByLabel("Billing address", { exact: true })
    .fill("1 Example Road, Berlin");
  await form.getByLabel("Country code", { exact: true }).fill("DE");
  const line = form.getByRole("group", { name: "Line 1", exact: true });
  await line
    .getByLabel("Service / description", { exact: true })
    .fill("AP08 manual quoted service");
  await line.getByLabel("Quantity", { exact: true }).fill("3");
  await line.getByLabel("Net unit price", { exact: true }).fill("12.00");
  await line.getByLabel("Discount (%)", { exact: true }).fill("12.5");
  await line.getByLabel("Tax rate (%)", { exact: true }).fill("19");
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

  const card = page.getByRole("article").filter({
    has: page.getByRole("heading", {
      name: `${recipient} · B2B · EUR`,
      exact: true,
    }),
  });
  await card.getByText("Edit offer draft", { exact: true }).press("Enter");
  const revision = card.getByRole("form", {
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
  const save = responseTo(page, `${base}/offers`, "POST");
  await revision
    .getByRole("button", { name: "Save new offer revision" })
    .press("Enter");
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
