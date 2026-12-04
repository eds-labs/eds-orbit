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

test("uses a supplier payment term and supports an explicit override or no term", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const suffix = Date.now();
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

  async function createTerm(
    name: string,
    dueDays: number,
    validFrom: string | null,
    discount: { days: number; basisPoints: number } | null = null,
  ) {
    return await create<{
      id: string;
      version: number;
      code: string;
      name: string;
    }>("/finance/payment-conditions", {
      kind: "term",
      code: `AP02-NET-${dueDays}-${suffix}`,
      name: `${name} ${suffix}`,
      validFrom,
      validUntil: null,
      dueDays,
      discount,
    });
  }
  const original = await createTerm("AP02 supplier Net 30", 30, "2026-12-01", {
    days: 0,
    basisPoints: 175,
  });
  const alternate = await createTerm("AP02 updated supplier Net 20", 20, null);
  const override = await createTerm("AP02 manual Net 45", 45, null);
  const supplier = await create<{ id: string; version: number }>(
    "/purchasing/suppliers",
    {
      partnerName: `AP02 Draft Terms Vendor ${suffix}`,
      defaultPurchaseCurrency: "EUR",
    },
  );
  const supplierPath = `${api}/purchasing/suppliers/${supplier.id}`;
  async function setSupplierTerm(
    version: number,
    defaultPaymentTermId: string,
  ) {
    const response = await page.request.patch(supplierPath, {
      headers,
      data: { version, defaultPaymentTermId },
    });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  }
  const configured = await setSupplierTerm(supplier.version, original.id);
  const article = await create<{ id: string }>("/inventory/articles", {
    sku: `DRAFT-TERM-${suffix}`,
    name: `Synthetic draft payment item ${suffix}`,
    baseUnitCode: "piece",
    location: "Receipt bay",
    activate: true,
  });
  const sourcesPath = `/purchasing/suppliers/${supplier.id}/sources`;
  const source = await create<{ id: string; version: number }>(sourcesPath, {
    articleId: article.id,
    supplierSku: "AP02-DRAFT-TERMS",
  });
  await create(`${sourcesPath}/${source.id}/prices`, {
    version: source.version,
    unitCode: "piece",
    currency: "EUR",
    net: "12.000001",
    validFrom: "2026-01-01",
  });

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
  const term = form.getByRole("combobox", {
    name: "Payment term",
    exact: true,
  });
  const selectedTerm = term.locator("option:checked");
  const currency = form.getByRole("combobox", {
    name: "Currency",
    exact: true,
  });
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

  await unit.selectOption("piece");
  await quantity.fill("3");
  await date.fill("2026-11-30");
  await expect(
    form.getByText("12.000001 EUR / piece", { exact: true }),
  ).toBeVisible();
  await expect(selectedTerm).toHaveText(
    "Supplier default · Unavailable in Finance",
  );
  await expect(submit).toBeDisabled();

  await date.fill("2026-12-01");
  await expect(selectedTerm).toHaveText(
    `Supplier default: ${original.name} (${original.code})`,
  );
  await expect(submit).toBeEnabled();
  await term.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("ap02-supplier-payment-term-draft-1440.png"),
  });
  const inherited = await saveDraft();
  expect(inherited.status(), await inherited.text()).toBe(200);
  expect(inherited.request().postDataJSON()).toMatchObject({
    expectedDefaultPaymentTermId: original.id,
  });
  expect(inherited.request().postDataJSON()).not.toHaveProperty(
    "paymentTermId",
  );
  const historical = await inherited.json();
  expect(historical.paymentTerm).toMatchObject({
    id: original.id,
    version: original.version,
    name: original.name,
    dueDays: 30,
    discount: { days: 0, basisPoints: 175 },
  });
  await expect(dialog.getByText("30 days", { exact: true })).toBeVisible();
  await expect(dialog.getByText("1.75%", { exact: true })).toBeVisible();
  await expect(dialog.getByText("0 days", { exact: true })).toBeVisible();

  await setSupplierTerm(configured.version, alternate.id);
  const stale = await saveDraft();
  expect(stale.status()).toBe(409);
  expect(await stale.json()).toMatchObject({
    error: { code: "PURCHASE_DEFAULT_PAYMENT_TERM_CHANGED" },
  });
  await expect(form.getByRole("alert")).toHaveText(
    "The supplier’s default payment term changed. Review your selection again.",
  );
  await expect(selectedTerm).toHaveText(
    `Supplier default: ${alternate.name} (${alternate.code})`,
  );
  await expect(currency.locator("option:checked")).toHaveText(
    "Supplier default (EUR)",
  );
  await expect(unit).toHaveValue("piece");
  await expect(date).toHaveValue("2026-12-01");
  await expect(quantity).toHaveValue("3");

  await term.selectOption(override.id);
  await expect(submit).toBeEnabled();
  for (const width of [761, 760, 320, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await term.scrollIntoViewIfNeeded();
    await expect(term).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await page.screenshot({
    path: testInfo.outputPath("ap02-supplier-payment-term-draft-390.png"),
  });
  const manual = await saveDraft();
  expect(manual.status(), await manual.text()).toBe(200);
  expect(manual.request().postDataJSON()).toMatchObject({
    paymentTermId: override.id,
  });
  expect(manual.request().postDataJSON()).not.toHaveProperty(
    "expectedDefaultPaymentTermId",
  );
  expect(await manual.json()).toMatchObject({
    paymentTerm: { id: override.id, name: override.name, dueDays: 45 },
  });

  await term.selectOption({ label: "No payment term" });
  const cleared = await saveDraft();
  expect(cleared.status(), await cleared.text()).toBe(200);
  expect(cleared.request().postDataJSON()).toMatchObject({
    paymentTermId: null,
  });
  expect(await cleared.json()).toMatchObject({ paymentTerm: null });
  await expect(
    dialog.getByText("Early-payment discount", { exact: true }),
  ).toHaveCount(0);

  const previousDraft = await page.request.get(
    `${draftsPath}/${historical.id}`,
  );
  expect(previousDraft.status(), await previousDraft.text()).toBe(200);
  expect(await previousDraft.json()).toEqual(historical);
  await dialog
    .getByRole("button", {
      name: `Draft ${historical.id.slice(0, 8)}`,
      exact: true,
    })
    .click();
  await expect(dialog.getByText("30 days", { exact: true })).toBeVisible();
  await expect(dialog.getByText("1.75%", { exact: true })).toBeVisible();
  await expect(dialog.getByText("0 days", { exact: true })).toBeVisible();
  await dialog
    .getByRole("textbox", { name: "Recipient", exact: true })
    .fill("Synthetic Warehouse");
  await dialog
    .getByRole("textbox", { name: "Street", exact: true })
    .fill("1 Synthetic Lane");
  await dialog
    .getByRole("textbox", { name: "Postal code", exact: true })
    .fill("10115");
  await dialog
    .getByRole("textbox", { name: "City", exact: true })
    .fill("Berlin");
  await dialog
    .getByRole("textbox", { name: "Country code", exact: true })
    .fill("DE");
  const [approval] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `${draftsPath}/${historical.id}/issue` &&
        response.request().method() === "POST",
    ),
    dialog.getByRole("button", { name: "Approve order", exact: true }).click(),
  ]);
  expect(approval.status(), await approval.text()).toBe(200);
  const order = await approval.json();
  expect(order.paymentTerm).toEqual(historical.paymentTerm);
  await page.goto(`/p/${projectId}/purchasing/orders?order=${order.id}`);
  await expect(page.getByText(original.name, { exact: true })).toBeVisible();
  await expect(page.getByText("30 days", { exact: true })).toBeVisible();
  const discount = page.getByText("1.75%", { exact: true });
  await expect(discount).toBeVisible();
  await expect(page.getByText("0 days", { exact: true })).toBeVisible();
  await discount.scrollIntoViewIfNeeded();
  await expect(discount).toBeInViewport();
  await page.screenshot({
    path: testInfo.outputPath("ap02-purchasing-skonto-390.png"),
  });
});

test("uses a supplier payment method and preserves independent payment terms", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const suffix = Date.now();
  const api = `/api/projects/${projectId}`;
  const draftsPath = `${api}/purchasing/order-drafts`;
  const priceOn = "2026-12-01";
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };

  async function create<T>(path: string, data: object): Promise<T> {
    const response = await page.request.post(api + path, { headers, data });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  }

  type Definition = { id: string; version: number; code: string; name: string };
  function createMethod(code: string, name: string, validFrom: string | null) {
    return create<Definition>("/finance/payment-conditions", {
      kind: "method",
      code: `AP02-${code}-${suffix}`,
      name: `${name} ${suffix}`,
      validFrom,
      validUntil: null,
    });
  }

  const original = await createMethod("WIRE", "AP02 supplier wire", priceOn);
  const alternate = await createMethod(
    "BANK",
    "AP02 supplier bank transfer",
    null,
  );
  const override = await createMethod("CARD", "AP02 manual card", null);
  const paymentTerm = await create<Definition>("/finance/payment-conditions", {
    kind: "term",
    code: `AP02-METHOD-NET30-${suffix}`,
    name: `AP02 independent Net 30 ${suffix}`,
    validFrom: null,
    validUntil: null,
    dueDays: 30,
    discount: null,
  });
  const supplier = await create<{ id: string; version: number }>(
    "/purchasing/suppliers",
    {
      partnerName: `AP02 Draft Method Vendor ${suffix}`,
      defaultPurchaseCurrency: "EUR",
    },
  );
  const supplierPath = `${api}/purchasing/suppliers/${supplier.id}`;
  async function setSupplierMethod(
    defaultPaymentMethodId: string,
    version: number,
  ): Promise<{ version: number }> {
    const response = await page.request.patch(supplierPath, {
      headers,
      data: { version, defaultPaymentMethodId },
    });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  }

  const configured = await setSupplierMethod(original.id, supplier.version);
  const article = await create<{ id: string }>("/inventory/articles", {
    sku: `DRAFT-METHOD-${suffix}`,
    name: `Synthetic draft payment method item ${suffix}`,
    baseUnitCode: "piece",
    location: "Receipt bay",
    activate: true,
  });
  const sourcesPath = `/purchasing/suppliers/${supplier.id}/sources`;
  const source = await create<{ id: string; version: number }>(sourcesPath, {
    articleId: article.id,
    supplierSku: "AP02-DRAFT-METHOD",
  });
  await create(`${sourcesPath}/${source.id}/prices`, {
    version: source.version,
    unitCode: "piece",
    currency: "EUR",
    net: "9.750001",
    validFrom: "2026-01-01",
  });

  await page.goto(`/p/${projectId}/purchasing?supplier=${supplier.id}`);
  const navigation = page.getByRole("navigation", { name: "Detail sections" });
  await navigation
    .getByRole("button", { name: "Sources", exact: true })
    .click();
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
  const method = form.getByRole("combobox", {
    name: "Payment method",
    exact: true,
  });
  const selectedMethod = method.locator("option:checked");
  const term = form.getByRole("combobox", {
    name: "Payment term",
    exact: true,
  });
  const currency = form.getByRole("combobox", {
    name: "Currency",
    exact: true,
  });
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

  await unit.selectOption("piece");
  await quantity.fill("3");
  await term.selectOption(paymentTerm.id);
  await date.fill("2026-11-30");
  await expect(
    form.getByText("9.750001 EUR / piece", { exact: true }),
  ).toBeVisible();
  await expect(selectedMethod).toHaveText(
    "Supplier default · Unavailable in Finance",
  );
  await expect(submit).toBeDisabled();

  await method.selectOption({ label: "No payment method" });
  await expect(submit).toBeEnabled();
  await date.fill(priceOn);
  await method.selectOption({
    label: `Supplier default: ${original.name} (${original.code})`,
  });
  await expect(submit).toBeEnabled();
  await method.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("ap02-supplier-payment-method-draft-1440.png"),
  });
  const inherited = await saveDraft();
  expect(inherited.status(), await inherited.text()).toBe(200);
  expect(inherited.request().postDataJSON()).toMatchObject({
    expectedDefaultPaymentMethodId: original.id,
    paymentTermId: paymentTerm.id,
  });
  expect(inherited.request().postDataJSON()).not.toHaveProperty(
    "paymentMethodId",
  );
  const historical = await inherited.json();
  expect(historical.paymentMethod).toEqual({
    id: original.id,
    name: original.name,
    code: original.code,
    version: original.version,
    supplierVersion: configured.version,
  });
  expect(historical.paymentTerm).toMatchObject({ id: paymentTerm.id });
  await expect(dialog.getByText(original.name, { exact: true })).toBeVisible();

  await setSupplierMethod(alternate.id, configured.version);
  const stale = await saveDraft();
  expect(stale.status()).toBe(409);
  expect(await stale.json()).toMatchObject({
    error: { code: "PURCHASE_DEFAULT_PAYMENT_METHOD_CHANGED" },
  });
  await expect(form.getByRole("alert")).toHaveText(
    "The supplier’s default payment method changed. Review your selection again.",
  );
  await expect(selectedMethod).toHaveText(
    `Supplier default: ${alternate.name} (${alternate.code})`,
  );
  await expect(currency.locator("option:checked")).toHaveText(
    "Supplier default (EUR)",
  );
  await expect(unit).toHaveValue("piece");
  await expect(date).toHaveValue(priceOn);
  await expect(quantity).toHaveValue("3");
  await expect(term).toHaveValue(paymentTerm.id);

  await method.selectOption(override.id);
  await expect(submit).toBeEnabled();
  for (const width of [761, 760, 320, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await method.scrollIntoViewIfNeeded();
    await expect(method).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await method.evaluate((field) => field.scrollIntoView({ block: "center" }));
  await expect(method).toBeInViewport({ ratio: 1 });
  await page.screenshot({
    path: testInfo.outputPath("ap02-supplier-payment-method-draft-390.png"),
  });

  const manual = await saveDraft();
  expect(manual.status(), await manual.text()).toBe(200);
  expect(manual.request().postDataJSON()).toMatchObject({
    paymentMethodId: override.id,
    paymentTermId: paymentTerm.id,
  });
  expect(manual.request().postDataJSON()).not.toHaveProperty(
    "expectedDefaultPaymentMethodId",
  );
  const overridden = await manual.json();
  expect(overridden.paymentMethod).toMatchObject({
    id: override.id,
    code: override.code,
  });
  expect(overridden.paymentMethod).not.toHaveProperty("supplierVersion");
  expect(overridden.paymentTerm).toMatchObject({ id: paymentTerm.id });

  await method.selectOption({ label: "No payment method" });
  const cleared = await saveDraft();
  expect(cleared.status(), await cleared.text()).toBe(200);
  expect(cleared.request().postDataJSON()).toMatchObject({
    paymentMethodId: null,
    paymentTermId: paymentTerm.id,
  });
  const none = await cleared.json();
  expect(none).not.toHaveProperty("paymentMethod");
  expect(none.paymentTerm).toMatchObject({ id: paymentTerm.id });
  const earlier = await page.request.get(`${draftsPath}/${historical.id}`);
  expect(earlier.status(), await earlier.text()).toBe(200);
  expect(await earlier.json()).toEqual(historical);

  await dialog
    .getByRole("button", {
      name: `Draft ${historical.id.slice(0, 8)}`,
      exact: true,
    })
    .click();
  await expect(dialog.getByText(original.name, { exact: true })).toBeVisible();
  await dialog
    .getByRole("textbox", { name: "Recipient", exact: true })
    .fill("Synthetic Warehouse");
  await dialog
    .getByRole("textbox", { name: "Street", exact: true })
    .fill("1 Synthetic Lane");
  await dialog
    .getByRole("textbox", { name: "Postal code", exact: true })
    .fill("10115");
  await dialog
    .getByRole("textbox", { name: "City", exact: true })
    .fill("Berlin");
  await dialog
    .getByRole("textbox", { name: "Country code", exact: true })
    .fill("DE");
  const [approval] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `${draftsPath}/${historical.id}/issue` &&
        response.request().method() === "POST",
    ),
    dialog.getByRole("button", { name: "Approve order", exact: true }).click(),
  ]);
  expect(approval.status(), await approval.text()).toBe(200);
  const order = await approval.json();
  expect(order.paymentMethod).toEqual(historical.paymentMethod);
  expect(order.paymentTerm).toEqual(historical.paymentTerm);
  await page.goto(`/p/${projectId}/purchasing/orders?order=${order.id}`);
  await expect(page.getByText(original.name, { exact: true })).toBeVisible();
  await expect(
    page.getByText(`(${original.code})`, { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(paymentTerm.name, { exact: true })).toBeVisible();
});
