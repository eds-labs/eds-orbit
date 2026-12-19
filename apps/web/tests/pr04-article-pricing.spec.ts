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

async function nativeRail(page: Page) {
  const open = page.getByRole("button", { name: "Open standard sections", exact: true });
  const rail = page.getByRole("navigation", { name: "Article sections", exact: true });
  await expect(rail.or(open).first()).toBeVisible();
  if (await open.isVisible()) await open.click();
  return rail;
}

async function standardList(page: Page, workspace: ReturnType<typeof setup>, suffix: string) {
  const { pricing, write } = workspace;
  const lists = await body<{ items: { listId: string; standard: boolean }[] }>(
    await page.request.get(`${pricing}/lists?currency=EUR&pageSize=50&on=${new Date().toISOString().slice(0, 10)}`),
  );
  const defaultList = lists.items.find(({ standard }) => standard);
  if (defaultList) return defaultList.listId;
  const listId = randomUUID();
  await write("/sales/pricing/lists/publish", {
    ...valid, listId, requestId: randomUUID(), expectedVersion: null, code: `ECON-${suffix}`, name: `Synthetic calculation ${suffix}`, currency: "EUR", standard: true,
  });
  return listId;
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
  const listId = await standardList(page, workspace, suffix);
  const standardPrice = {
    ...valid, ruleId: randomUUID(), requestId: randomUUID(), expectedVersion: null,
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
  const rail = await nativeRail(page);
  const section = async (label: string) => rail.getByRole("button", { name: label, exact: true }).click();
  const panel = page.getByTestId("article-pricing");
  const field = (label: string) => panel.getByLabel(label, { exact: true });
  await page.getByLabel("Name", { exact: true }).fill("Unsaved article name from another section");
  await section("Price overview");
  await expect(panel.getByText("100.00 EUR", { exact: true }).first()).toBeVisible();
  await expect(panel.getByText("Gross unavailable without tax context")).toBeVisible();
  await field("Tax rate for preview (%)").fill("19");
  await panel.getByRole("button", { name: "Refresh price preview" }).click();
  await expect(panel.getByText(/119\.00 EUR gross/)).toBeVisible();

  await section("Customer conditions");
  await panel.getByRole("combobox", { name: "Customer (optional)", exact: true }).selectOption(customer.partnerId);
  await panel.getByRole("button", { name: "Refresh price preview" }).click();
  await expect(panel.getByText("85.00 EUR", { exact: true }).first()).toBeVisible();
  await section("Calculation");
  await panel.getByRole("combobox", { name: "Calculation cost basis", exact: true }).selectOption("cheapest");
  await panel.getByRole("button", { name: "Review calculation" }).click();
  await expect(panel.getByText("45.00 EUR", { exact: true })).toBeVisible();
  await expect(panel.getByText("52.94 %", { exact: true })).toBeVisible();
  await expect(panel.getByText("112.50 %", { exact: true })).toBeVisible();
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
  await expect(panel.getByRole("region", { name: "Compare purchase prices" })).toBeVisible();
  await expect(panel.getByRole("link", { name: supplierName, exact: true })).toBeVisible();

  await write(`/sales/pricing/articles/${id}/calculation/policy`, {
    currency: "EUR", mode: "warn", minimumMarginBasisPoints: 1500, costBasis: "cheapest",
    reason: "Synthetic minimum margin policy for a quantity tier", expectedVersion: null, requestId: randomUUID(),
  });
  await section("Sales prices");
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


  await write(`/sales/pricing/articles/${id}/calculation/policy`, {
    currency: "EUR", mode: "warn", minimumMarginBasisPoints: 1500, costBasis: "cheapest",
    reason: "Synthetic minimum margin policy for a quantity tier", expectedVersion: null, requestId: randomUUID(),
  });
  await section("Sales prices");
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

  await section("General");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Unsaved article name from another section");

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
  const listId = await standardList(page, workspace, suffix);
  await write("/sales/pricing/rules/publish", {
    ...valid, ruleId: randomUUID(), requestId: randomUUID(), expectedVersion: null,
    scope: "list", articleId: set.id, currency: "EUR", unitCode: "piece",
    listId, customerId: null, groupId: null, priority: 0,
    value: { kind: "price", net: "75", combinable: false, campaign: false, convert: false },
  } satisfies SalesPriceRuleInput);
  await page.goto(article(set.id));
  const rail = await nativeRail(page);
  await rail.getByRole("button", { name: "Calculation", exact: true }).click();
  const panel = page.getByTestId("article-pricing");
  await panel.getByRole("combobox", { name: "Calculation cost basis" }).selectOption("cheapest");
  await panel.getByLabel("Additional set costs net (optional)").fill("5");
  await panel.getByRole("button", { name: "Review calculation" }).click();
  await expect(panel.getByRole("heading", { name: /Bill of materials calculation · Revision/ })).toBeVisible();
  for (const amount of ["75.00 EUR", "45.000000 EUR", "30.00 EUR", "2 piece · 24.000000 EUR", "1 piece · 16.000000 EUR"]) {
    await expect(panel.getByText(amount, { exact: true }).first()).toBeVisible();
  }
  await page.screenshot({ path: testInfo.outputPath("pr04-set-calculation-1440-en-light.png"), animations: "disabled" });
});
