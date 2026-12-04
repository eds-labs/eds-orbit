import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner and purchasable article fixture",
);

test("validates quantities and reopens the selected tier in a purchase draft", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const supplierName = `AP02 Draft Vendor ${Date.now()}`;
  await signIn(page);
  const origin = new URL(page.url()).origin;
  const api = `/api/projects/${projectId}`;
  async function create(path: string, data: object) {
    const response = await page.request.post(api + path, {
      headers: { origin },
      data,
    });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  }
  const partner = await create("/crm/partners", {
    name: supplierName,
    kind: "business",
  });
  const supplier = await create("/purchasing/suppliers", {
    partnerId: partner.id,
  });
  const result = await page.request.get(
    `${api}/purchasing/articles?q=AP02-SOURCE-ARTICLE`,
  );
  expect(result.status()).toBe(200);
  const [article] = (await result.json()).items;
  expect(article.sku).toBe("AP02-SOURCE-ARTICLE");
  const source = await create(`/purchasing/suppliers/${supplier.id}/sources`, {
    articleId: article.id,
    supplierSku: "000DRAFT-BROWSER",
  });
  await create(
    `/purchasing/suppliers/${supplier.id}/sources/${source.id}/prices`,
    {
      version: source.version,
      unitCode: "piece",
      currency: "EUR",
      net: "23.450001",
      validFrom: "2026-01-01",
      conditions: {
        minOrderQuantity: "2",
        orderMultiple: "1",
        tiers: [{ minQuantity: "5", net: "20.444444" }],
      },
    },
  );
  await page.goto(`/p/${projectId}/purchasing`);
  const search = page.getByLabel("Find suppliers", { exact: true });
  await search.fill(supplierName);
  await search.press("Enter");
  await page.getByRole("button", { name: supplierName, exact: true }).click();
  await page.getByRole("tab", { name: "Sources", exact: true }).click();
  await page.getByRole("button", { name: "Prices", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Purchase prices",
    exact: true,
  });
  await dialog.getByText("Purchase order drafts", { exact: true }).click();
  const draft = dialog.getByRole("form", {
    name: "Purchase order draft",
    exact: true,
  });
  await draft
    .getByRole("combobox", { name: "Currency", exact: true })
    .selectOption("EUR");
  await draft
    .getByRole("combobox", { name: "Purchasing unit", exact: true })
    .selectOption("piece");
  await draft.getByLabel("Price date", { exact: true }).fill("2026-12-01");
  const quantity = draft.getByLabel("Quantity", { exact: true });
  const save = draft.getByRole("button", {
    name: "Save order draft",
    exact: true,
  });
  await expect(draft.getByText(/minimum order quantity/i)).toBeVisible();
  await expect(save).toBeDisabled();
  await quantity.fill("3");
  const baseQuote = draft.getByText("23.450001 EUR / piece", { exact: true });
  await expect(baseQuote).toBeVisible();
  await expect(save).toBeEnabled();
  await quantity.fill("4.5");
  await expect(draft.getByText(/multiple/i)).toBeVisible();
  await expect(baseQuote).toHaveCount(0);
  await expect(save).toBeDisabled();
  await quantity.fill("5");
  await expect(
    draft.getByText(/20\.444444 EUR \/ piece · Tier from 5\.000000 piece/),
  ).toBeVisible();
  await expect(baseQuote).toHaveCount(0);
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/purchasing/order-drafts") &&
      response.request().method() === "POST",
  );
  await save.click();
  const response = await saved;
  expect(response.status(), await response.text()).toBe(200);
  expect((await response.json()).lines).toMatchObject([
    {
      quantity: "5.000000",
      price: { net: "20.444444", appliedTierMinimum: "5.000000" },
    },
  ]);
  await expect(
    dialog.getByText("Order draft saved", { exact: true }),
  ).toBeVisible();
  const lineName = "AP02 Synthetic Purchasing Article · 5.000000 piece";
  const visibleLine = dialog.getByText(lineName, { exact: true });
  await visibleLine.scrollIntoViewIfNeeded();
  await expect(visibleLine).toBeInViewport();
  await page.screenshot({
    path: testInfo.outputPath("purchasing-order-draft-desktop.png"),
  });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Prices", exact: true }).click();
  await dialog.getByText("Purchase order drafts", { exact: true }).click();
  await dialog.getByRole("button", { name: /^Draft [0-9a-f]{8}$/ }).click();
  await expect(dialog.getByText(lineName, { exact: true })).toBeVisible();
  await expect(
    dialog.getByText("Tier from 5.000000 piece", { exact: true }),
  ).toBeVisible();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await visibleLine.scrollIntoViewIfNeeded();
    await expect(visibleLine).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.screenshot({
      path: testInfo.outputPath(`purchasing-order-draft-${width}.png`),
    });
  }
});

test("uses the supplier purchase currency and preserves an explicit alternative", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const supplierName = `AP02 Draft Currency Vendor ${Date.now()}`;
  const api = `/api/projects/${projectId}`;
  const draftsPath = `${api}/purchasing/order-drafts`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  async function create<T>(path: string, data: object): Promise<T> {
    const response = await page.request.post(api + path, { headers, data });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  }
  const supplier = await create<{ id: string; version: number }>(
    "/purchasing/suppliers",
    { partnerName: supplierName, defaultPurchaseCurrency: "EUR" },
  );
  const articleResponse = await page.request.get(
    `${api}/purchasing/articles?q=AP02-SOURCE-ARTICLE`,
  );
  expect(articleResponse.status()).toBe(200);
  const [article] = (await articleResponse.json()).items;
  expect(article.sku).toBe("AP02-SOURCE-ARTICLE");
  const sourcesPath = `/purchasing/suppliers/${supplier.id}/sources`;
  const source = await create<{ id: string; version: number }>(sourcesPath, {
    articleId: article.id,
    supplierSku: "AP02-DRAFT-CURRENCY",
  });
  let sourceVersion = source.version;
  for (const [currency, net] of [
    ["EUR", "13.125001"],
    ["GBP", "18.750009"],
    ["USD", "24.250007"],
  ]) {
    const price = await create<{ sourceVersion: number }>(
      `${sourcesPath}/${source.id}/prices`,
      {
        version: sourceVersion,
        unitCode: "piece",
        currency,
        net,
        validFrom: "2026-01-01",
      },
    );
    sourceVersion = price.sourceVersion;
  }

  await page.goto(`/p/${projectId}/purchasing?supplier=${supplier.id}`);
  const sections = page.getByRole("navigation", { name: "Detail sections" });
  await sections.getByRole("button", { name: "Sources", exact: true }).click();
  await page.getByRole("button", { name: "Prices", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Purchase prices",
    exact: true,
  });
  await dialog.getByText("Purchase order drafts", { exact: true }).click();
  const form = dialog.getByRole("form", {
    name: "Purchase order draft",
    exact: true,
  });
  const currency = form.getByRole("combobox", {
    name: "Currency",
    exact: true,
  });
  const selectedCurrency = currency.locator("option:checked");
  const unit = form.getByRole("combobox", {
    name: "Purchasing unit",
    exact: true,
  });
  const date = form.getByLabel("Price date", { exact: true });
  const quantity = form.getByLabel("Quantity", { exact: true });
  const submit = form.getByRole("button", {
    name: "Save order draft",
    exact: true,
  });
  const quote = (amount: string) => form.getByText(amount, { exact: true });
  async function saveDraft() {
    const [response] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === draftsPath &&
          response.request().method() === "POST",
      ),
      submit.click(),
    ]);
    return response;
  }

  await expect(selectedCurrency).toHaveText("Supplier default (EUR)");
  await unit.selectOption("piece");
  await date.fill("2026-12-01");
  await quantity.fill("2");
  const euroQuote = quote("13.125001 EUR / piece");
  await expect(euroQuote).toBeVisible();
  await euroQuote.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("ap02-supplier-currency-draft-1440.png"),
  });
  const initial = await saveDraft();
  expect(initial.status(), await initial.text()).toBe(200);
  expect(initial.request().postDataJSON()).toMatchObject({
    expectedDefaultCurrency: "EUR",
  });
  expect(initial.request().postDataJSON()).not.toHaveProperty("currency");
  const inherited = await initial.json();
  expect(inherited).toMatchObject({
    currency: "EUR",
    defaultCurrencySupplierVersion: supplier.version,
    lines: [{ price: { currency: "EUR", net: "13.125001" } }],
  });

  const updated = await page.request.patch(
    `${api}/purchasing/suppliers/${supplier.id}`,
    {
      headers,
      data: { version: supplier.version, defaultPurchaseCurrency: "GBP" },
    },
  );
  expect(updated.status(), await updated.text()).toBe(200);
  const stale = await saveDraft();
  expect(stale.status()).toBe(409);
  expect(await stale.json()).toMatchObject({
    error: { code: "PURCHASE_DEFAULT_CURRENCY_CHANGED" },
  });
  await expect(form.getByRole("alert")).toHaveText(
    "The supplier’s default purchase currency changed. Review the currency and price again.",
  );
  await expect(selectedCurrency).toHaveText("Supplier default (GBP)");
  await expect(quote("18.750009 GBP / piece")).toBeVisible();
  await expect(unit).toHaveValue("piece");
  await expect(date).toHaveValue("2026-12-01");
  await expect(quantity).toHaveValue("2");

  await currency.selectOption("USD");
  const dollarQuote = quote("24.250007 USD / piece");
  await expect(dollarQuote).toBeVisible();
  for (const width of [761, 760, 320, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await dollarQuote.scrollIntoViewIfNeeded();
    await expect(dollarQuote).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await page.screenshot({
    path: testInfo.outputPath("ap02-supplier-currency-draft-390.png"),
  });
  const overridden = await saveDraft();
  expect(overridden.status(), await overridden.text()).toBe(200);
  expect(overridden.request().postDataJSON()).toMatchObject({
    currency: "USD",
  });
  expect(overridden.request().postDataJSON()).not.toHaveProperty(
    "expectedDefaultCurrency",
  );
  const manual = await overridden.json();
  expect(manual).toMatchObject({
    currency: "USD",
    lines: [{ price: { currency: "USD", net: "24.250007" } }],
  });
  expect(manual).not.toHaveProperty("defaultCurrencySupplierVersion");

  const historical = await page.request.get(`${draftsPath}/${inherited.id}`);
  expect(historical.status(), await historical.text()).toBe(200);
  expect(await historical.json()).toEqual(inherited);
});
