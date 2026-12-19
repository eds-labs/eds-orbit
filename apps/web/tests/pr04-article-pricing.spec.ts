import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesPriceRuleInput } from "../../../packages/schemas/src/sales-pricing";
import { body, mutate } from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const valid = { validFrom: "2020-01-01", validUntil: null, archived: false };
test.skip(process.env.E2E_PR04_PRICING !== "1" || !existsSync(SEED), "requires the isolated PR04 browser owner fixture");

function setup(page: Page) {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as { projectId: string };
  const api = `/api/projects/${projectId}`;
  return {
    api,
    pricing: `${api}/sales/pricing`,
    projectId,
    write: <T>(path: string, value: object) => mutate(page, api + path, value).then(body<T>),
    article: (id: string) => `/p/${projectId}/inventory/articles/${id}`,
  };
}

async function articleRail(page: Page) {
  const rail = page.getByRole("navigation", { name: /^(Layout|Article) sections$/ });
  await expect(rail).toBeVisible();
  const pricingGroup = rail.locator("summary").filter({ hasText: "Prices and calculation" });
  if (await pricingGroup.isVisible()) await pricingGroup.click();
  return rail;
}

async function standardList(page: Page, workspace: ReturnType<typeof setup>, suffix: string) {
  const { pricing, write } = workspace;
  const lists = await body<{ items: { listId: string; standard: boolean; validFrom: string }[] }>(
    await page.request.get(`${pricing}/lists?currency=EUR&pageSize=50&on=${new Date().toISOString().slice(0, 10)}`),
  );
  const defaultList = lists.items.find(({ standard }) => standard);
  if (defaultList) return defaultList;
  const listId = randomUUID();
  await write("/sales/pricing/lists/publish", {
    ...valid, listId, requestId: randomUUID(), expectedVersion: null, code: `ECON-${suffix}`, name: `Synthetic calculation ${suffix}`, currency: "EUR", standard: true,
  });
  return { listId, validFrom: valid.validFrom };
}

test("quotes prices and costs from the native article, preserves its draft and publishes one reviewed revision", async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  const workspace = setup(page);
  const { api, pricing, write, article } = workspace;
  const suffix = randomUUID().slice(0, 7).toUpperCase();
  const sku = `ECON-${suffix}`;
  const name = `Synthetic calculation article ${suffix}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await signIn(page);
  const { id } = await write<{ id: string }>("/inventory/articles", { sku, name, baseUnitCode: "piece", activate: true });
  const supplierName = `Synthetic quotation source ${suffix}`;
  const supplier = await write<{ id: string }>("/purchasing/suppliers", { partnerName: supplierName });
  const supplierPath = `/purchasing/suppliers/${supplier.id}/sources`;
  const source = await write<{ id: string; version: number }>(supplierPath, { articleId: id, supplierSku: sku });
  await write(`${supplierPath}/${source.id}/prices`, { version: source.version, unitCode: "piece", net: "40", currency: "EUR", validFrom: valid.validFrom });
  const customerName = `Synthetic calculation buyer ${suffix}`;
  const customer = await write<{ id: string; partnerId: string }>("/sales/customers", { partnerName: customerName });
  const { listId, validFrom } = await standardList(page, workspace, suffix);
  const standardPrice = {
    ...valid, validFrom, ruleId: randomUUID(), requestId: randomUUID(), expectedVersion: null,
    scope: "list", articleId: id, currency: "EUR", unitCode: "piece",
    listId, customerId: null, groupId: null, priority: 0,
    value: { kind: "price", net: "100", combinable: true, campaign: false, convert: false },
  } satisfies SalesPriceRuleInput;
  const listRule = await write<{ ruleId: string; version: number }>("/sales/pricing/rules/publish", standardPrice);
  await write("/sales/pricing/conditions/publish", {
    ...standardPrice, requestId: randomUUID(), ruleId: randomUUID(), scope: "customer", customerId: customer.id, listId: null,
    value: { kind: "discount", discount: { type: "percent", basisPoints: 1500 } },
  } satisfies SalesPriceRuleInput);

  await page.goto(article(id));
  const rail = await articleRail(page);
  const section = async (name: string | RegExp) => rail.getByRole("button", { name, exact: true }).click();
  const panel = page.getByTestId("article-pricing").filter({ visible: true });
  const field = (label: string) => panel.getByLabel(label, { exact: true });
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Unsaved article name from another section");
  await section("Price overview");
  await expect(panel.getByText("100.00 EUR", { exact: true }).first()).toBeVisible();
  await expect(panel.getByText("Gross unavailable without tax context")).toBeVisible();
  await panel.getByText("Preview parameters", { exact: true }).click();
  await field("Tax rate for preview (%)").fill("19");
  await panel.getByRole("button", { name: "Refresh price preview" }).click();
  await expect(panel.getByText(/119\.00 EUR gross/)).toBeVisible();

  await section("Customer conditions");
  const customerParameters = panel.getByText("Preview parameters", { exact: true });
  if (!await panel.getByRole("combobox", { name: "Customer (optional)", exact: true }).isVisible()) {
    await customerParameters.click();
  }
  await panel.getByRole("combobox", { name: "Customer (optional)", exact: true }).selectOption(customer.partnerId);
  await panel.getByRole("button", { name: "Refresh price preview" }).click();
  await expect(panel.getByText("85.00 EUR", { exact: true }).first()).toBeVisible();
  await section("Calculation");
  await panel.getByRole("combobox", { name: "Calculation cost basis", exact: true }).selectOption("cheapest");
  await panel.getByRole("button", { name: "Review calculation" }).click();
  await expect(panel.getByText("45.00 EUR", { exact: true })).toBeVisible();
  await expect(panel.getByText("52.94 %", { exact: true })).toBeVisible();
  await expect(panel.getByText("112.50 %", { exact: true })).toBeVisible();
  await panel.getByText("Gross profit", { exact: true }).evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: testInfo.outputPath("pr04-calculation-1440-en-light.png"), animations: "disabled" });

  await panel.getByRole("combobox", { name: "Pricing strategy", exact: true }).selectOption("markup");
  await field("Target (%)").fill("20");
  await panel.getByRole("button", { name: "Review calculation" }).click();
  await expect(panel.getByText("48.00 EUR", { exact: true }).last()).toBeVisible();
  await panel.getByRole("combobox", { name: "Pricing strategy", exact: true }).selectOption("targetMargin");
  await panel.getByRole("button", { name: "Review calculation" }).click();
  await expect(panel.getByText("50.00 EUR", { exact: true }).last()).toBeVisible();
  await panel.getByRole("button", { name: "Prepare price revision" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish reviewed price revision" });
  await dialog.getByRole("combobox", { name: "Target price list", exact: true }).selectOption(listId);
  await dialog.getByRole("combobox", { name: "Target price rule", exact: true }).selectOption(listRule.ruleId);
  await dialog.getByLabel("Reason for publication").fill("Approved calculation from native article");
  await dialog.getByRole("button", { name: "Review target revision", exact: true }).click();
  await expect(dialog.getByText("The target revision passed review.", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Publish price revision", exact: true }).click();
  await expect(panel.getByText("Price revision published.", { exact: true })).toBeVisible();

  const history = await body<{ items: { version: number; value: { net: string } }[] }>(
    await page.request.get(`${pricing}/rules/${listRule.ruleId}/history`),
  );
  expect(history.items.map(({ version, value }) => [version, value.net])).toEqual([[2, "50.000000"], [1, "100.000000"]]);
  await section("Price history");
  await expect(panel.getByText(/50\.000000 EUR/).first()).toBeVisible();
  await panel.getByRole("button", { name: "Purchase prices", exact: true }).click();
  await expect(panel.getByText(/40\.000000 EUR/).first()).toBeVisible();
  await section("Purchase prices");
  await panel.getByText("Advanced purchase price comparison", { exact: true }).click();
  await expect(panel.getByRole("region", { name: "Compare purchase prices" })).toBeVisible();
  await expect(panel.getByRole("link", { name: supplierName, exact: true })).toBeVisible();

  await write(`/sales/pricing/articles/${id}/calculation/policy`, {
    currency: "EUR", mode: "warn", minimumMarginBasisPoints: 1500, costBasis: "cheapest",
    reason: "Synthetic minimum margin policy for a quantity tier", expectedVersion: null, requestId: randomUUID(),
  });
  await section(/^Sales prices$|^Sales price lists and tiers$/);
  await panel.getByText("Advanced price rules and tiers", { exact: true }).click();
  await panel.getByRole("listitem").filter({ hasText: /50\.000000 EUR/ }).getByRole("button", { name: "Open revision in price editor" }).click();
  const editor = page.getByRole("dialog", { name: "Edit price revision" });
  await editor.getByRole("button", { name: "Add price tier" }).click();
  const tierQuantity = editor.getByLabel("Price tier from quantity", { exact: true });
  const tierAmount = editor.getByLabel("Net per unit", { exact: true });
  await tierQuantity.fill("10");
  await tierAmount.fill("44");
  await editor.getByRole("button", { name: "Review change", exact: true }).click();
  await editor.getByRole("button", { name: "Publish revision", exact: true }).click();
  await expect(editor.getByText("The minimum margin policy requires review of the exact target revision.")).toBeVisible();
  await expect(tierQuantity).toHaveValue("10");
  await expect(tierAmount).toHaveValue("44");
  await editor.getByRole("button", { name: "Review target revision", exact: true }).click();
  await expect(editor.getByText(/Quantity breakpoint · 10 · 44(?:\.0+)? EUR · Warning/)).toBeVisible();
  await editor.getByLabel("Reason for publication").fill("Accepted the tested volume price warning");
  await expect(editor.getByRole("button", { name: "Publish reviewed revision", exact: true })).toHaveCount(0);
  await editor.getByRole("checkbox", { name: "I acknowledge the minimum margin warning." }).check();
  await page.screenshot({ path: testInfo.outputPath("pr04-tier-margin-warning-1440-en-light.png"), animations: "disabled" });
  await editor.getByRole("button", { name: "Publish reviewed revision", exact: true }).click();
  await expect(panel.getByText("The price revision is published.", { exact: true })).toBeVisible();
  const tierHistory = await body<{ items: { version: number; value: { tiers?: { minimum: string; net: string }[] } }[] }>(
    await page.request.get(`${pricing}/rules/${listRule.ruleId}/history`),
  );
  expect(tierHistory.items.map(({ version }) => version)).toEqual([3, 2, 1]);
  expect(tierHistory.items[0]?.value.tiers).toEqual([{ minimum: "10", net: "44" }]);

  await section(/^General$|^Master data$/);
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Unsaved article name from another section");

  const returned = await body<{ name: string }>(await page.request.get(`${api}/inventory/articles/${id}`));
  expect(returned.name).toBe(name);
  await page.getByRole("button", { name: "Discard draft", exact: true }).click();
  await section("Price overview");
  await page.setViewportSize({ width: 2560, height: 900 });
  await expect(panel).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.evaluate(() => localStorage.setItem("orbit.locale", "de"));
  // The earlier name draft was checked through the native API. Use a fresh
  // document for the localized visual assertions.
  await page.goto(`${article(id)}?articleSection=pricing-calculation`);
  await page.emulateMedia({ colorScheme: "dark" });
  for (const width of [761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(panel.getByRole("button", { name: "Kalkulation prüfen", exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), {
      message: `Article calculation fits at ${width}px`,
    }).toBe(true);
    if (width <= 390) {
      await panel.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`pr04-calculation-${width}-de-dark.png`), animations: "disabled" });
    }
  }
});

test("uses the active native kit composition while keeping a separate set price", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const workspace = setup(page);
  const { api, write, article } = workspace;
  const suffix = randomUUID().slice(0, 7).toUpperCase();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const tax = await write<{ id: string }>("/inventory/tax-classes", { code: `KIT-${suffix}`, name: `Synthetic set tax class ${suffix}` });
  async function createPart(label: string) {
    return write<{ id: string }>("/inventory/articles", {
      sku: `KIT-${label}-${suffix}`, name: `Synthetic component ${label} ${suffix}`, baseUnitCode: "piece", activate: true,
      master: { taxClassId: tax.id },
    });
  }
  const partA = await createPart("A");
  const partB = await createPart("B");
  const supplier = await write<{ id: string }>("/purchasing/suppliers", { partnerName: `Synthetic set supplier ${suffix}` });
  const supplierPath = `/purchasing/suppliers/${supplier.id}/sources`;
  async function sourcePrice(id: string, label: string, net: string) {
    const source = await write<{ id: string; version: number }>(supplierPath, { articleId: id, supplierSku: `KIT-${label}-${suffix}` });
    await write(`${supplierPath}/${source.id}/prices`, { version: source.version, unitCode: "piece", net, currency: "EUR", validFrom: valid.validFrom });
  }
  await sourcePrice(partA.id, "A", "12");
  await sourcePrice(partB.id, "B", "16");
  const set = await write<{ id: string; version: number }>("/inventory/articles", {
    sku: `KIT-${suffix}`, name: `Synthetic managed set ${suffix}`, baseUnitCode: "piece", master: { articleType: "bundle", taxClassId: tax.id },
  });
  const bom = `/inventory/articles/${set.id}/bom`;
  const draft = await body<{ versions: { revision: number }[] }>(await mutate(page, api + bom, {
    description: null, validUntil: null,
    components: [
      { articleId: partA.id, quantity: "2", unitCode: "piece", note: null },
      { articleId: partB.id, quantity: "1", unitCode: "piece", note: null },
    ],
  }, "PUT"));
  await write(bom + "/activate", { version: draft.versions[0]!.revision });
  await write(`/inventory/articles/${set.id}/lifecycle`, { target: "active", version: set.version });
  const { listId, validFrom } = await standardList(page, workspace, suffix);
  await write("/sales/pricing/rules/publish", {
    ...valid, validFrom, ruleId: randomUUID(), requestId: randomUUID(), expectedVersion: null,
    scope: "list", articleId: set.id, currency: "EUR", unitCode: "piece",
    listId, customerId: null, groupId: null, priority: 0,
    value: { kind: "price", net: "75", combinable: false, campaign: false, convert: false },
  } satisfies SalesPriceRuleInput);
  await page.goto(article(set.id));
  const rail = await articleRail(page);
  await rail.getByRole("button", { name: "Calculation", exact: true }).click();
  const panel = page.getByTestId("article-pricing").filter({ visible: true });
  await panel.getByRole("combobox", { name: "Calculation cost basis" }).selectOption("cheapest");
  await panel.getByLabel("Additional set costs net (optional)").fill("5");
  await panel.getByRole("button", { name: "Review calculation" }).click();
  await expect(panel.getByRole("heading", { name: /Bill of materials calculation · Revision/ })).toBeVisible();
  for (const amount of ["75.00 EUR", "45.000000 EUR", "30.00 EUR", "2 piece · 24.000000 EUR", "1 piece · 16.000000 EUR"]) {
    await expect(panel.getByText(amount, { exact: true }).first()).toBeVisible();
  }
  await panel.getByRole("heading", { name: /Bill of materials calculation · Revision/ }).evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: testInfo.outputPath("pr04-set-calculation-1440-en-light.png"), animations: "disabled" });
});

test("edits direct selling prices and publishes native revisions from the article", async ({ page }) => {
  test.setTimeout(150_000);
  const workspace = setup(page);
  const { api, pricing, write, article } = workspace;
  const suffix = randomUUID().slice(0, 7).toUpperCase();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const { id } = await write<{ id: string }>("/inventory/articles", {
    sku: `DIRECT-${suffix}`, name: `Synthetic direct prices ${suffix}`, baseUnitCode: "piece", activate: true,
  });
  const standard = await standardList(page, workspace, suffix);
  const additionalId = randomUUID();
  await write("/sales/pricing/lists/publish", {
    ...valid, listId: additionalId, requestId: randomUUID(), expectedVersion: null,
    code: `DIRECT-${suffix}`, name: `Synthetic price list ${suffix}`, currency: "EUR", standard: false,
  });
  const supplier = await write<{ id: string }>("/purchasing/suppliers", { partnerName: `Synthetic direct cost ${suffix}` });
  const supplierPath = `/purchasing/suppliers/${supplier.id}/sources`;
  const source = await write<{ id: string; version: number }>(supplierPath, {
    articleId: id, supplierSku: `COST-${suffix}`,
  });
  const preferred = await body<{ version: number }>(await page.request.patch(`${api}${supplierPath}/${source.id}`, {
    headers: { origin: new URL(page.url()).origin },
    data: { version: source.version, preference: { preferred: true, expectedPreferredId: null } },
  }));
  await write(`${supplierPath}/${source.id}/prices`, {
    version: preferred.version, unitCode: "piece", net: "40", currency: "EUR", validFrom: valid.validFrom,
  });

  await page.goto(article(id));
  const rail = await articleRail(page);
  const overview = rail.getByRole("button", { name: "Price overview", exact: true });
  const sales = rail.getByRole("button", { name: /^Sales prices$|^Sales price lists and tiers$/ });
  await overview.click();
  const panel = page.getByTestId("article-pricing").filter({ visible: true });
  await panel.getByRole("button", { name: "Open sales prices", exact: true }).click();
  await expect(sales).toHaveAttribute("aria-current", /^(location|true)$/);
  const direct = panel.getByRole("region", { name: "Direct sales prices" });
  await expect(panel.getByText("Open central price management", { exact: true })).toBeHidden();
  await expect(panel.getByLabel("Tax rate for preview (%)")).toBeHidden();

  async function publish(formName: string, field: string, amount: string) {
    const form = direct.getByRole("form", { name: formName, exact: true });
    const input = form.getByLabel(field, { exact: true });
    await expect(input).toBeEditable();
    await input.fill(amount);
    await form.getByRole("button", { name: "Review change" }).click();
    await form.getByRole("button", { name: "Publish price revision", exact: true }).click();
    await expect(form.getByRole("button", { name: "Review change" })).toBeHidden();
  }

  const standardForm = direct.getByRole("form", { name: "Standard selling price", exact: true });
  const standardNet = standardForm.getByLabel("Standard selling price (net)", { exact: true });
  const standardGross = standardForm.getByLabel("Standard selling price (gross)", { exact: true });
  await expect(standardGross).not.toBeEditable();
  await publish("Standard selling price", "Standard selling price (net)", "100");
  await expect(standardNet).toHaveValue(/^100(?:\.0+)?$/);
  await standardForm.getByLabel("VAT rate (%)", { exact: true }).fill("19");
  await expect(standardGross).toHaveValue("119.00");
  await publish("Standard selling price", "Standard selling price (gross)", "142.80");
  await expect(standardNet).toHaveValue(/^120(?:\.0+)?$/);

  await direct.getByRole("combobox", { name: "Additional sales price list", exact: true }).selectOption(additionalId);
  await publish("Additional selling price", "Additional list price (net)", "110");
  await publish("Recommended retail price", "Recommended retail price (net)", "150");
  await publish("Minimum selling price", "Minimum selling price (net)", "80");

  const { items } = await body<{ items: { ruleId: string; listId: string | null; version: number; value: {kind: string; net: string} }[] }>(
    await page.request.get(`${pricing}/rules?articleId=${id}&currency=EUR&unitCode=piece`),
  );
  expect(items.map(({ listId, version, value }) => [listId, version, value.kind, value.net])).toEqual(expect.arrayContaining([
    [standard.listId, 2, "price", "120.000000"],
    [additionalId, 1, "price", "110.000000"],
    [null, 1, "retail", "150.000000"],
    [null, 1, "floor", "80.000000"],
  ]));
  expect(items).toHaveLength(4);

  await overview.click();
  await expect(panel.getByText("80.00 EUR", { exact: true }).last()).toBeVisible();
  await expect(panel.getByText("66.67 %", { exact: true })).toBeVisible();
  await expect(panel.getByText(/142\.80 EUR gross/)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel.getByText("66.67 %", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });

  await sales.click();
  await standardNet.fill("999");
  await overview.click();
  await expect(panel.getByText(/142\.80 EUR gross/)).toBeVisible();
  await panel.getByText("Preview parameters", { exact: true }).click();
  await expect(panel.getByRole("button", { name: "Refresh price preview" })).toBeDisabled();
  await page.getByRole("link", { name: "Back to article list", exact: true }).click();
  const transition = page.getByRole("dialog", { name: "Unsaved changes" });
  await expect(transition).toBeVisible();
  await expect(transition.getByRole("button", { name: "Save and continue" })).toBeDisabled();
  await transition.getByRole("button", { name: "Keep editing", exact: true }).click();
  await sales.click();
  await expect(standardNet).toHaveValue("999");
  await standardForm.getByRole("button", { name: "Discard change" }).click();
  await expect(standardNet).toHaveValue(/^120(?:\.0+)?$/);
});
