import { openArticleListOption } from "./article-list-options-helpers";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesPriceRuleInput } from "../../../packages/schemas/src/sales-pricing";
import { body, mutate } from "./ap08-invoice-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(process.env.E2E_PR06_PRICING !== "1" || !existsSync(SEED), "requires the isolated PR06 owner and Studio flags");

test("Studio shows authorized prices and Quick edit uses the native price revision guard", async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as { projectId: string };
  const root = `/p/${projectId}`;
  const api = `/api/projects/${projectId}`;
  const suffix = randomUUID().slice(0, 7);
  const sku = `PR06-${suffix}`;
  const name = `Synthetic Studio pricing article ${suffix}`;
  const on = new Date().toISOString().slice(0, 10);
  const valid = { validFrom: on, validUntil: null, archived: false };
  const write = <T>(path: string, value: object) => mutate(page, api + path, value).then(body<T>);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const { id } = await write<{ id: string }>("/inventory/articles", { sku, name, baseUnitCode: "piece", activate: true });
  const supplier = await write<{ id: string }>("/purchasing/suppliers", { partnerName: `Synthetic Studio preferred ${suffix}` });
  const sources = `/purchasing/suppliers/${supplier.id}/sources`;
  const source = await write<{ id: string; version: number }>(sources, { articleId: id, supplierSku: sku });
  const preferred = await body<{ version: number }>(await page.request.patch(`${api}${sources}/${source.id}`, {
    headers: { origin: new URL(page.url()).origin },
    data: { version: source.version, preference: { preferred: true, expectedPreferredId: null } },
  }));
  await write(`${sources}/${source.id}/prices`, {
    version: preferred.version, unitCode: "piece", net: "40", currency: "EUR", validFrom: on,
  });

  const base = "/sales/pricing";
  const lists = await body<{ items: { listId: string; standard: boolean }[] }>(
    await page.request.get(`${api}${base}/lists?currency=EUR&pageSize=50&on=${on}`),
  );
  const defaultList = lists.items.find(({ standard }) => standard);
  const listId = defaultList?.listId ?? randomUUID();
  if (!defaultList) await write(base + "/lists/publish", {
    ...valid, listId, requestId: randomUUID(), expectedVersion: null, code: sku.toUpperCase(), name, currency: "EUR", standard: true,
  });
  const initial = {
    ...valid, ruleId: randomUUID(), requestId: randomUUID(), expectedVersion: null,
    scope: "list", articleId: id, currency: "EUR", unitCode: "piece",
    listId, customerId: null, groupId: null, priority: 0,
    value: { kind: "price", net: "100", combinable: false, campaign: false, convert: false },
  } satisfies SalesPriceRuleInput;
  await write(base + "/rules/publish", initial);
  const quoteReads: string[] = [];
  const pricingReads: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === `${api}${base}/articles/${id}/overview`) quoteReads.push(path);
    if (path.startsWith(api + base) || path.endsWith("/cost-basis")) pricingReads.push(path);
  });

  await page.goto(root + "/inventory?erpView=articles");
  await openArticleListOption(page, "Columns and sorting");
  await expect(page.getByRole("button", { name: "Customize columns" })).toBeVisible();
  const search = page.getByLabel("Search articles", { exact: true });
  await search.fill(sku);
  await search.press("Enter");
  await page.getByRole("button", { name: sku + " · " + name, exact: true }).click();
  const quick = page.getByRole("region", { name: "Article quick details", exact: true });
  const prices = quick.getByRole("tab", { name: "Prices", exact: true });
  await expect(prices).toBeVisible();
  expect(quoteReads).toEqual([]);
  await prices.press("Enter");
  await expect(quick.getByText("100.00 EUR", { exact: true })).toBeVisible();
  await expect(quick.getByRole("region", { name: "Price summary" }).getByText("Preferred purchase price", { exact: true })).toBeVisible();
  await expect(quick.getByRole("region", { name: "Price summary" }).getByText("40.00 EUR", { exact: true })).toBeVisible();
  const editor = quick.getByRole("form", { name: "Standard selling price", exact: true });
  const net = editor.getByLabel("Standard selling price (net)", { exact: true });
  await expect(net).toBeEditable();
  expect(quoteReads.length).toBeGreaterThan(0);
  await expect(editor.getByRole("button", { name: "Add price tier" })).toHaveCount(0);
  await net.fill("120");
  await quick.getByRole("link", { name: "Open price lists and tiers", exact: true }).click();
  const transition = page.getByRole("dialog", { name: "Unsaved changes", exact: true });
  await expect(transition.getByRole("button", { name: "Save and continue", exact: true })).toBeDisabled();
  await transition.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(net).toHaveValue("120");

  await editor.getByRole("button", { name: "Review change", exact: true }).click();
  await expect(editor.getByText("Price revision reviewed.", { exact: true })).toBeVisible();
  await write(base + "/rules/publish", {
    ...initial, requestId: randomUUID(), expectedVersion: 1, value: { ...initial.value, net: "110" },
  });
  await editor.getByRole("button", { name: "Publish price revision", exact: true }).click();
  await expect(editor.getByText("The price changed while you were editing.", { exact: true })).toBeVisible();
  await editor.getByRole("button", { name: "Discard change", exact: true }).click();
  await expect(quick.getByText("110.00 EUR", { exact: true })).toBeVisible();
  await expect(net).toBeEditable();
  await net.fill("120");
  await editor.getByRole("button", { name: "Review change", exact: true }).click();
  await editor.getByRole("button", { name: "Publish price revision", exact: true }).click();
  await expect(quick.getByText("120.00 EUR", { exact: true })).toBeVisible();
  await editor.getByText(/^Effective price/).click();
  await expect(editor.getByText("Fixed price revision", { exact: true })).toBeVisible();
  await expect(editor.getByText("3", { exact: true })).toBeVisible();

  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
    await page.emulateMedia({ colorScheme: width === 1440 ? "light" : "dark" });
    await expect(prices).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    const heading = quick.getByRole("heading", { name: "Sales prices", exact: true });
    await heading.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await expect(heading).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`pr06-quick-prices-${width}.png`), animations: "disabled" });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await quick.getByRole("link", { name: "Open article details", exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true, level: 1 })).toBeVisible();
  await expect(page.locator("[data-full-article-studio]")).toBeVisible();
  const rail = page.getByRole("navigation", { name: "Layout sections", exact: true });
  await expect(page.getByRole("navigation", { name: "Article sections", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open standard sections", exact: true })).toHaveCount(0);
  await rail.getByText("Prices & calculation", { exact: true }).click();
  const overview = rail.getByRole("button", { name: "Price overview", exact: true });
  await overview.click();
  const summary = page.getByRole("region", { name: "Price overview", exact: true });
  await expect(summary.getByRole("region", { name: "Price summary" }).getByText("120.00 EUR", { exact: true })).toBeVisible();
  for (const [label, child] of [
    ["Sales prices & tiers", "Open central price management"],
    ["Customer conditions", "Customer price preview"],
    ["Calculation", "Review calculation"],
    ["Price history", "Revision evidence"],
  ]) {
    await rail.getByRole("button", { name: label, exact: true }).click();
    const section = page.getByRole("region", { name: label, exact: true });
    if (label === "Sales prices & tiers") {
      await section.getByText("Advanced price rules and tiers", { exact: true }).click();
    }
    await expect(section.getByText(child, { exact: true }).first()).toBeVisible();
  }

  await page.goto(root + `/inventory/articles/${id}?articleSection=pricing-purchase`);
  await page.getByText("Advanced purchase price comparison", { exact: true }).click();
  await expect(page.getByRole("region", { name: "Compare purchase prices", exact: true })).toBeVisible();
  await expect(rail.getByRole("button", { name: "Purchase prices", exact: true })).toHaveAttribute("aria-current", "location");

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileSections = rail.getByRole("combobox", { name: "Layout sections", exact: true });
  await expect(mobileSections).toHaveValue("pricing-purchase");
  await mobileSections.selectOption("master");
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue(name);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByRole("link", { name: "Edit layout", exact: true }).click();
  await expect(page).toHaveURL(/\/studio\/inventory\.article\.detail/);
  const previous = pricingReads.length;
  await expect(page.getByText("Sales prices & tiers", { exact: true }).first()).toBeVisible();
  expect(pricingReads).toHaveLength(previous);
});
