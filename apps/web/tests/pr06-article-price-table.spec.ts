import { openArticleListOption } from "./article-list-options-helpers";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import { body, mutate } from "./ap08-invoice-helpers";

test.skip(process.env.E2E_PR06_PRICING !== "1" || !existsSync(SEED), "requires the isolated PR06 owner and Studio flags");

test("persists optional pricing columns and compares only visible page values", async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as { projectId: string };
  const path = `/p/${projectId}/inventory?erpView=articles`;
  const api = `/api/projects/${projectId}`;
  const prefix = `PR06-TABLE-${randomUUID().slice(0, 7).toUpperCase()}`;
  const on = new Date().toISOString().slice(0, 10);
  const store = <T>(target: string, value: object) => mutate(page, api + target, value).then(body<T>);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const records = [];
  for (const [part, price] of [["A", "19"], ["B", "85"], ["C", ""]] as const) {
    const sku = prefix + "-" + part;
    const name = `Synthetic table price ${part}`;
    const { id } = await store<{ id: string }>("/inventory/articles", { sku, name, baseUnitCode: "piece", activate: true });
    records.push({ id, sku, name, price });
  }
  const listId = randomUUID();
  const linkedList = {
    listId, archived: false, code: prefix, name: "Synthetic selected table list",
    currency: "EUR", standard: false, validFrom: on, validUntil: null,
  };
  await store("/sales/pricing/lists/publish", { ...linkedList, requestId: randomUUID(), expectedVersion: null });
  for (const { id, price } of records.filter(({ price }) => price)) {
    await store("/sales/pricing/rules/publish", {
      ruleId: randomUUID(), requestId: randomUUID(), expectedVersion: null, archived: false,
      scope: "list", articleId: id, currency: "EUR", unitCode: "piece", listId,
      customerId: null, groupId: null, validFrom: on, validUntil: null, priority: 0,
      value: { kind: "price", net: price, combinable: false, campaign: false, convert: false },
    });
  }

  const search = page.getByLabel("Search articles", { exact: true });
  const articles = page.getByRole("table", { name: "Articles", exact: true });
  async function searchFixtures() {
    await expect(page.getByRole("button", { name: "Columns and sorting", exact: true })).toBeVisible();
    await search.fill(prefix);
    await search.press("Enter");
    await expect(articles.getByRole("row")).toHaveCount(4);
  }
  await page.goto(path);
  await searchFixtures();
  const preference = `${api}/studio/tables/inventory.article.list/preferences`;
  const current = await body<{ revision: number; context?: string }>(
    await page.request.get(preference),
  );
  await body(await mutate(page, preference, {
    expectedRevision: current.revision, context: current.context,
    preferences: { schemaVersion: 1, quick: null, views: [], activeId: null, defaultId: null },
  }, "PUT"));
  await page.reload();
  await searchFixtures();
  await openArticleListOption(page, "Columns and sorting");
  await page.getByRole("button", { name: "Customize columns" }).click();
  const edit = page.getByRole("dialog", { name: "Customize columns" });
  await edit.getByRole("checkbox", { name: "Selected Sales list net", exact: true }).check();
  await edit.getByRole("button", { name: "Selected Sales list net · Move up", exact: true }).press("Enter");
  await edit.getByRole("button", { name: "Save personal changes", exact: true }).click();
  await expect(articles.getByRole("columnheader", { name: "Selected Sales list net", exact: true })).toBeVisible();
  await expect(articles.getByText("Select a price list", { exact: true })).toHaveCount(3);

  await openArticleListOption(page, /^Price context/);
  await expect(page.getByRole("button", { name: "Customize columns" })).toBeHidden();
  await page.getByLabel("Price effective on").fill(on);
  await page.getByLabel("Search price list").fill(prefix);
  await page.getByRole("combobox", { name: "Price list", exact: true }).selectOption(listId);
  await page.getByRole("button", { name: "Apply price context" }).click();
  await expect(articles.getByText("19 EUR", { exact: true })).toBeVisible();
  await expect(articles.getByText("85 EUR", { exact: true })).toBeVisible();
  await expect(articles.locator('[aria-label="No value"]')).toHaveCount(1);

  await openArticleListOption(page, "Price comparison");
  await expect(page.getByLabel("Price effective on")).toBeHidden();
  await page.getByLabel("Price column on this page").selectOption("selectedListNet");
  await page.getByLabel("Price order on this page").selectOption("desc");
  await expect(articles.getByRole("row").nth(1)).toContainText(records[1]!.sku);
  await expect(articles.getByRole("columnheader", { name: "Selected Sales list net" })).toHaveAttribute("aria-sort", "descending");
  await page.getByLabel("Price filter on this page").selectOption("missing");
  await expect(articles.getByRole("row")).toHaveCount(2);
  await expect(articles.getByRole("row").nth(1)).toContainText(records[2]!.sku);
  await expect(page.getByText("1 of 3 on this page", { exact: true })).toBeVisible();
  await expect(page.getByText("1–3 of 3", { exact: true })).toBeVisible();
  await page.getByLabel("Price filter on this page").selectOption("all");
  await expect(articles.getByRole("row")).toHaveCount(4);
  await page.screenshot({ path: testInfo.outputPath("pr06-table-price-comparison.png"), animations: "disabled" });

  await page.reload();
  await searchFixtures();
  await expect(articles.getByRole("columnheader", { name: "Selected Sales list net", exact: true })).toBeVisible();
  await expect(articles.getByText("85 EUR", { exact: true })).toBeVisible();
  await store("/sales/pricing/lists/publish", { ...linkedList, archived: true, requestId: randomUUID(), expectedVersion: 1 });
  await page.reload();
  await searchFixtures();
  await expect(articles.getByText("Price list archived", { exact: true })).toHaveCount(3);

  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
    await page.emulateMedia({ colorScheme: width === 1440 ? "light" : "dark" });
    await expect(page.getByRole("button", { name: "Price comparison", exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`pr06-table-prices-${width}.png`), animations: "disabled" });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => localStorage.setItem("orbit.locale", "de"));
  await page.goto(path);
  const germanSearch = page.getByLabel("Artikel suchen", { exact: true });
  await germanSearch.fill(prefix);
  await germanSearch.press("Enter");
  await expect(page.getByRole("cell", { name: "Preisliste archiviert", exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Preisvergleich", exact: true })).toBeVisible();
});
