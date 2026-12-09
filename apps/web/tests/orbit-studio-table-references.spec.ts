import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import {
  articleListTable,
  articleStockTable,
  partnerListTable,
} from "../../../packages/studio/src/table-references.ts";
import {
  emptyStudioTablePreferences,
  type StudioTableLayout,
} from "../../../packages/studio/src/table.ts";

const enabled = process.env.E2E_STUDIO === "tables";
test.skip(
  !["tables", "off"].includes(process.env.E2E_STUDIO ?? "") || !existsSync(SEED),
  "requires isolated Studio table browser acceptance",
);
const evidence = resolve(".runtime/studio04-evidence");
type Entity = { id: string; version: number };
type Article = Entity & { positions: Entity[]; sku: string; name: string };

async function request<T>(page: Page, method: string, path: string, data?: object): Promise<T> {
  const response = await page.request.fetch(path, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
  expect(response.status(), `${method} ${path}: ${await response.text()}`).toBe(200);
  return response.json();
}

async function fixture(page: Page) {
  const { projectId } = JSON.parse(await readFile(SEED, "utf8")) as { projectId: string };
  await signIn(page);
  const api = "/api/projects/" + projectId;
  return { api, root: "/p/" + projectId, inventory: api + "/inventory" };
}

async function publish(
  page: Page,
  api: string,
  tableId: string,
  transform: (layout: StudioTableLayout) => StudioTableLayout,
) {
  const path = api + "/studio/tables/" + tableId;
  const personal = await request<{ revision: number }>(page, "GET", path + "/preferences");
  await request(page, "PUT", path + "/preferences", {
    expectedRevision: personal.revision,
    preferences: emptyStudioTablePreferences,
  });
  const { revision, standardLayout } = await request<{
    revision: number;
    standardLayout: StudioTableLayout;
  }>(page, "GET", path);
  const { revision: draft } = await request<{ revision: number }>(page, "PUT", path + "/draft", {
    expectedRevision: revision,
    layout: transform(standardLayout),
  });
  return request(page, "POST", path + "/publish", { expectedRevision: draft });
}

async function capture(page: Page, name: string) {
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: resolve(evidence, name + ".png"), fullPage: true });
}

function whenArticleQuery(page: Page, inventory: string, expected: Record<string, string>) {
  return page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === inventory + "/articles" &&
      response.request().method() === "GET" &&
      Object.entries(expected).every(([key, value]) => url.searchParams.get(key) === value);
  });
}

test("flag off retains native article columns, filters and list routes", async ({ page }) => {
  test.skip(enabled);
  const { root, api } = await fixture(page);
  await page.goto(root + "/inventory?erpView=articles");
  await expect(page.getByText("Columns and sorting", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Customize columns", exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Search articles", exact: true }).or(
    page.getByRole("searchbox", { name: "Search articles", exact: true }),
  )).toBeVisible();
  expect((await page.request.get(`${api}/studio/tables/${articleListTable.id}/active`)).status()).toBe(404);
});

test("article layout defaults flow through the native category, filter, sort and pagination contract", async ({ page }) => {
  test.skip(!enabled);
  await page.setViewportSize({ width: 1536, height: 1000 });
  const { root, api, inventory } = await fixture(page);
  const key = randomUUID().slice(0, 8);
  const title = "Studio filter " + key;
  const categoryName = "Studio measuring devices " + key;
  const category = await request<Entity>(page, "POST", inventory + "/categories", {
    name: categoryName, parentId: null, sortOrder: 1,
  });
  const first = await request<Article>(page, "POST", inventory + "/articles", {
    sku: "AP04-A-" + key,
    name: title + " alpha transmitter",
    baseUnitCode: "piece",
    location: "Studio north warehouse",
    activate: true,
  });
  const second = await request<Article>(page, "POST", inventory + "/articles", {
    sku: "AP04-B-" + key,
    name: title + " beta transmitter",
    baseUnitCode: "piece",
    location: "Studio north warehouse",
    activate: true,
  });
  for (const article of [first, second]) {
    await request(page, "PATCH", inventory + "/articles/" + article.id, {
      version: article.version,
      categoryIds: [category.id],
    });
  }
  await request(page, "POST", inventory + "/articles/" + first.id + "/positions", {
    location: "Studio south warehouse",
  });
  const third = await request<Article>(page, "POST", inventory + "/articles", {
    sku: "AP04-C-" + key,
    name: title + " other category",
    baseUnitCode: "piece",
  });

  await publish(page, api, articleListTable.id, (layout) => ({
    ...layout,
    sorting: [{ id: "name", direction: "desc" }],
    filters: layout.filters.map((filter) => filter.id === "q"
      ? { ...filter, value: { operator: "contains", value: title } }
      : filter.id === "lifecycle"
        ? { ...filter, visible: true, value: { operator: "equals", value: "active" } }
        : filter),
  }));
  await publish(page, api, articleStockTable.id, (layout) => ({
    ...layout,
    columns: layout.columns.map((column) => column.id === "onHand"
      ? { ...column, label: "Warehouse balance" }
      : column.id === "reserved" ? { ...column, visible: false } : column),
  }));

  const initialQuery = whenArticleQuery(page, inventory, {
    q: title, lifecycle: "active", sort: "name", direction: "desc", page: "1", pageSize: "25",
  });
  await page.goto(root + "/inventory?erpView=articles");
  expect((await initialQuery).status()).toBe(200);
  const grid = page.getByRole("table", { name: "Articles", exact: true });
  const search = page.getByRole("searchbox", { name: "Search articles", exact: true });
  await expect(search).toHaveValue(title);
  await expect(grid.getByRole("row").nth(1)).toContainText(second.name);
  await expect(grid.getByRole("row").nth(2)).toContainText(first.name);
  await expect(grid.getByText(third.name, { exact: true })).toHaveCount(0);
  const filters = page.locator('[data-studio-filter-region="master"]');
  await expect(filters.getByLabel("Item status", { exact: true })).toHaveValue("active");
  await capture(page, "ap04-filter-runtime");
  await filters.locator(":scope > details > summary").click();
  const categoryButton = page.getByRole("button", { name: new RegExp(`^${categoryName} `) });
  if (!(await categoryButton.isVisible())) {
    await page.getByRole("button", { name: "Workspace context", exact: true }).click();
  }
  await expect(categoryButton).toBeVisible();
  await capture(page, "ap04-article-list");

  const categoryQuery = whenArticleQuery(page, inventory, { category: category.id, q: title });
  await categoryButton.click();
  expect((await categoryQuery).status()).toBe(200);
  const bySku = whenArticleQuery(page, inventory, {
    category: category.id, q: title, sort: "sku", direction: "asc", page: "1",
  });
  await grid.getByRole("button", { name: "SKU", exact: true }).click();
  expect((await bySku).status()).toBe(200);
  await expect(grid.getByRole("row").nth(1)).toContainText(first.name);

  await page.setViewportSize({ width: 800, height: 1024 });
  await capture(page, "ap04-article-tablet");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(392);
  const scroll = grid.locator("..");
  await expect.poll(() => scroll.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  await scroll.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
  await expect.poll(() => scroll.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  await capture(page, "ap04-article-mobile");

  await page.setViewportSize({ width: 1536, height: 1000 });
  await grid.getByRole("button", { name: first.sku + " · " + first.name, exact: true }).click();
  await page.getByRole("link", { name: "Open article details", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/inventory/articles/${first.id}`));
  const rail = page.getByRole("navigation", { name: "Layout sections", exact: true });
  await rail.getByText("Stock and logistics", { exact: true }).click();
  await rail.getByRole("button", { name: "Stock positions", exact: true }).click();
  const stock = page.getByRole("table", { name: "Stock positions", exact: true });
  await expect(stock.getByRole("columnheader", { name: "Warehouse balance" })).toBeVisible();
  await expect(stock.getByRole("columnheader", { name: "Reserved" })).toHaveCount(0);
  await expect(stock.getByText("Studio north warehouse")).toBeVisible();
  await expect(stock.getByText("Studio south warehouse")).toBeVisible();
  await expect(page.getByText("Add stock position", { exact: true })).toBeVisible();
  await capture(page, "ap04-nested-stock");
});

test("CRM partner directory uses its own published columns and native search", async ({ page }) => {
  test.skip(!enabled);
  await page.setViewportSize({ width: 1536, height: 1000 });
  const { root, api } = await fixture(page);
  const name = "Studio CRM partner " + randomUUID().slice(0, 8);
  await request(page, "POST", api + "/crm/partners", { name, kind: "business" });
  await publish(page, api, partnerListTable.id, (layout) => ({
    ...layout,
    columns: layout.columns.map((column) => column.id === "kind"
      ? { ...column, label: "Business classification" }
      : column.id === "roles" ? { ...column, visible: false } : column),
    filters: layout.filters.map((filter) => filter.id === "q"
      ? { ...filter, value: { operator: "contains", value: name } } : filter),
  }));
  const query = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === api + "/crm/partners" && url.searchParams.get("q") === name;
  });
  await page.goto(root + "/crm/partners");
  expect((await query).status()).toBe(200);
  const table = page.getByRole("table", { name: "Business partners", exact: true });
  await expect(table.getByRole("columnheader", { name: "Business classification" })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "CRM labels", exact: true })).toHaveCount(0);
  await expect(table.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Edit table layout", exact: true })).toHaveAttribute("href", /\/tables\/crm\.partner\.list/);
  await capture(page, "ap04-crm-partners");
});
