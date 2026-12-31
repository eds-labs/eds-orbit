import { existsSync, readFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
const tableId = "sales.orders";
const searchName = "Search orders";
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 order fixture");

async function enter(page: Page) {
  await signIn(page);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const project = `/p/${projectId}`;
  const api = `/api/projects/${projectId}`;
  return {
    project,
    api,
    list: `${project}/sales/orders`,
    orders: `${api}/finance/sales/orders`,
  };
}

function table(page: Page) {
  return page.getByTestId("sales-orders-table");
}

async function submitSearch(page: Page, query: string) {
  const search = page.getByRole("searchbox", { name: searchName });
  await search.fill(query);
  await search.press("Enter");
}

test("pages real orders, finds a service beyond the first 100 and returns to selected work", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const fixture = await enter(page);
  await page.setViewportSize({ width: 1536, height: 900 });
  await page.goto(`${fixture.list}?erpView=sales-orders`);
  await expect(
    page.getByRole("heading", { name: "Orders", exact: true }),
  ).toBeVisible();
  // Observe the Orders workspace, after the sign-in dashboard has unmounted.
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  expect(await (await page.request.get(fixture.orders)).json()).toMatchObject({
    total: 126,
    counts: { all: 126, open: 84, closed: 42 },
  });
  await expect(
    table(page).getByRole("button", { name: /^AP08-ORDER-/ }),
  ).toHaveCount(25);
  const sortHeader = table(page).getByRole("columnheader", {
    name: "Order",
    exact: true,
  });
  if ((await sortHeader.getAttribute("aria-sort")) !== "ascending") {
    await sortHeader.getByRole("button").click();
  }
  await expect(sortHeader).toHaveAttribute("aria-sort", "ascending");
  const firstPage = Array.from({ length: 25 }, (_, index) =>
    `AP08-ORDER-${String(index + 1).padStart(3, "0")}`,
  );
  const references = table(page).getByRole("link", { name: /^AP08-ORDER-/ });
  await expect(references).toHaveText(firstPage);
  const searched = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === fixture.orders &&
      url.searchParams.get("q") === "Orders Customer" &&
      response.ok();
  });
  await submitSearch(page, "Orders Customer");
  await searched;
  const next = page.getByRole("button", { name: "Next page", exact: true });
  const pageTwo = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === fixture.orders &&
      new URL(response.url()).searchParams.get("page") === "2" &&
      response.ok(),
  );
  await next.click();
  const secondOrders = await (await pageTwo).json();
  expect(secondOrders).toMatchObject({ page: 2, total: 126 });
  const reference = secondOrders.items[0].orderNumber as string;
  expect(firstPage).not.toContain(reference);
  expect(reference).toBe("AP08-ORDER-026");
  await expect(
    table(page).getByRole("checkbox", { name: "Select order AP08-ORDER-027" }),
  ).toHaveCount(0);
  const mark = table(page).getByRole("checkbox", {
    name: "Select order AP08-ORDER-028",
    exact: true,
  });
  await mark.check();
  await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
  const row = table(page).getByRole("button", { name: reference, exact: true });
  await row.press("Enter");
  await page.getByRole("link", { name: "Open order", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: reference, exact: true }),
  ).toBeFocused();
  await page.getByRole("link", { name: "Back to orders", exact: true }).click();
  await expect(page.getByRole("searchbox", { name: searchName })).toHaveValue(
    "Orders Customer",
  );
  await expect(
    table(page).getByRole("button", { name: reference, exact: true }),
  ).toBeFocused();

  await expect(mark).toBeChecked();
  const filters = page.getByRole("region", {
    name: "Order filters",
    exact: true,
  });
  const status = filters.getByRole("group", {
    name: "Order status",
    exact: true,
  });
  await status.getByRole("button", { name: "Closed 42", exact: true }).click();
  await expect(
    page.getByText("1–25 of 42 orders", { exact: true }),
  ).toBeVisible();
  await status
    .getByRole("button", { name: "All orders 126", exact: true })
    .click();
  await expect(
    page.getByText("1–25 of 126 orders", { exact: true }),
  ).toBeVisible();

  const groups = filters.getByRole("combobox", {
    name: "More work groups",
    exact: true,
  });
  const open = status.getByRole("button", { name: /^Open\b/ });
  await open.press("Enter");
  await groups.selectOption("partially_delivered");
  const combined = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === fixture.orders &&
      url.searchParams.get("q") === "AP08-ORDER-125" &&
      url.searchParams.get("orderStatus") === "open" &&
      url.searchParams.get("workGroup") === "partially_delivered" &&
      response.ok()
    );
  });
  await submitSearch(page, "AP08-ORDER-125");
  expect(await (await combined).json()).toMatchObject({
    total: 1,
    counts: { all: 1, open: 1, closed: 0, draft: 0 },
    groupCounts: { partially_delivered: 1 },
  });
  await expect(open).toHaveAttribute("aria-pressed", "true");
  await expect(groups).toHaveValue("partially_delivered");
  await expect(
    table(page).getByRole("link", { name: /^AP08-ORDER-/ }),
  ).toHaveText(["AP08-ORDER-125"]);
  await filters
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  await expect(
    filters.getByRole("searchbox", { name: searchName }),
  ).toHaveValue("");
  await expect(
    filters.getByRole("searchbox", { name: searchName }),
  ).toBeFocused();
  await expect(
    status.getByRole("button", { name: "All orders 126", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(groups).toHaveValue("");
  await expect(sortHeader).toHaveAttribute("aria-sort", "ascending");

  await submitSearch(page, "Isolated last-page service");
  await expect(
    table(page).getByRole("button", { name: /^AP08-ORDER-/ }),
  ).toHaveCount(1);
  await expect(
    table(page).getByRole("button", { name: "AP08-ORDER-126" }),
  ).toBeVisible();
  await submitSearch(page, "no synthetic match");
  await expect(
    table(page).getByRole("button", { name: /^AP08-ORDER-/ }),
  ).toHaveCount(0);
  await expect(
    page.getByText("No orders found", { exact: true }),
  ).toBeVisible();
  await submitSearch(page, "");
  await expect(
    table(page).getByRole("button", { name: /^AP08-ORDER-/ }),
  ).toHaveCount(25);

  for (const width of [320, 390, 759, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      page.getByRole("searchbox", { name: searchName }),
    ).toBeVisible();
    await expect(next).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
    if (mode === "studio" && (width === 390 || width === 2560)) {
      await page.emulateMedia({
        colorScheme: width === 390 ? "dark" : "light",
      });
      await page.screenshot({
        path: testInfo.outputPath(`orders-${width}.png`),
        animations: "disabled",
      });
    }
  }
  expect(errors).toEqual([]);
});

test("discovers, publishes and restores the Sales-only table layout", async ({
  page,
}, testInfo) => {
  test.skip(mode !== "studio");
  test.setTimeout(150_000);
  const fixture = await enter(page);
  const definitionPath = `${fixture.api}/studio/tables/${tableId}`;
  const original = await (await page.request.get(fixture.orders)).json();
  const domainWrites: string[] = [];
  page.on("request", (request) => {
    if (
      ["POST", "PUT", "PATCH", "DELETE"].includes(request.method()) &&
      new URL(request.url()).pathname.startsWith(`${fixture.api}/finance/sales`)
    )
      domainWrites.push(request.url());
  });
  await page.setViewportSize({ width: 1536, height: 1000 });
  await page.goto("/manage/system/studio");
  await expect(
    page.getByRole("heading", { name: "Orbit Studio", exact: true }),
  ).toBeVisible();
  const region = page.getByRole("region", { name: "Table layouts" });
  await expect(
    region.getByRole("listitem").filter({ hasText: tableId }),
  ).toBeVisible();
  await expect(
    region.getByText("inventory.article.list", { exact: true }),
  ).toHaveCount(0);

  await page.goto(`${fixture.project}/studio`);
  await region
    .getByRole("listitem")
    .filter({ hasText: tableId })
    .getByRole("link", { name: "Edit table layout" })
    .click();
  const library = page.getByRole("complementary", { name: "Column library" });
  await expect(library).toBeVisible();
  await library.getByLabel("Search columns").fill("orderNumber");
  await library.getByRole("button", { name: /^Order Protected/ }).click();
  const properties = page.getByRole("region", { name: "Properties" });
  await properties.getByLabel("Pinning").selectOption("left");
  const preview = page.getByRole("region", { name: "Table preview" });
  await expect(
    preview.locator('th[data-studio-pin="left"]').first(),
  ).toContainText(/Order/);
  await page.screenshot({
    path: testInfo.outputPath("studio-orders-preview.png"),
  });
  await properties.getByRole("tab", { name: "Filter", exact: true }).click();
  const filterDefault = properties.getByLabel(
    "Order, customer or item · Default value",
  );
  await filterDefault.fill("AP08-ORDER-126");
  await filterDefault.press("Tab");
  await properties
    .getByRole("checkbox", {
      name: "Order work group",
      exact: true,
    })
    .uncheck();
  await page.getByLabel("Layout name").fill("AP08 Orders acceptance layout");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Draft saved.")).toBeVisible();
  await page
    .getByRole("button", { name: "Publish layout", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  await expect(page.getByText("Table layout published.")).toBeVisible();
  const publication = await (
    await page.request.get(`${definitionPath}/active`)
  ).json();
  expect(publication.source).toBe("published");
  expect(
    publication.layout.filters.find(({ id }: { id: string }) => id === "q")
      .value.value,
  ).toBe("AP08-ORDER-126");
  expect(publication.layout.filters).toContainEqual(
    expect.objectContaining({ id: "workGroup", visible: false }),
  );
  expect(
    publication.layout.columns.find(
      ({ id }: { id: string }) => id === "orderNumber",
    ).pin,
  ).toBe("left");

  const preferenceEndpoint = `${definitionPath}/preferences`;
  const previous = await (await page.request.get(preferenceEndpoint)).json();
  if (previous.preferences.quick || previous.preferences.views.length) {
    const cleared = await page.request.put(preferenceEndpoint, {
      headers: { origin: new URL(page.url()).origin },
      data: {
        expectedRevision: previous.revision,
        context: previous.context,
        preferences: {
          schemaVersion: 1,
          activeId: null,
          defaultId: null,
          quick: null,
          views: [],
        },
      },
    });
    expect(cleared.status(), await cleared.text()).toBe(200);
  }
  await page.goto(fixture.list);
  await expect(
    table(page).locator('th[data-studio-pin="left"]').first(),
  ).toContainText(/Order/);
  await expect(
    table(page).getByRole("button", { name: /^AP08-ORDER-/ }),
  ).toHaveCount(1);
  await expect(
    table(page).getByRole("button", { name: "AP08-ORDER-126" }),
  ).toBeVisible();
  const filters = page.getByRole("region", {
    name: "Order filters",
    exact: true,
  });
  const groups = filters.getByRole("group", {
    name: "Order work groups",
    exact: true,
  });
  await expect(groups).toBeHidden();
  await filters.getByText("More filters", { exact: true }).press("Enter");
  await expect(groups).toBeVisible();
  await expect(
    groups.getByRole("combobox", { name: "More work groups" }),
  ).toBeVisible();
  await page.goto(`${fixture.project}/studio/tables/${tableId}`);
  await page.getByRole("button", { name: "Versions", exact: true }).click();
  await expect(
    page
      .getByRole("dialog", { name: "Layout versions", exact: true })
      .getByText("AP08 Orders acceptance layout", { exact: true }),
  ).toBeVisible();
  const restore = page.getByRole("button", {
    name: "Restore standard layout",
    exact: true,
  });
  const confirmation = page.getByRole("dialog", {
    name: "Restore table layout",
    exact: true,
  });
  await restore.click();
  const cancel = confirmation.getByRole("button", {
    name: "Cancel",
    exact: true,
  });
  await expect(cancel).toBeFocused();
  await cancel.press("Escape");
  await expect(restore).toBeFocused();
  await restore.click();
  await confirmation
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  await expect(page.getByText("Table layout restored.")).toBeVisible();
  expect(
    await (await page.request.get(`${definitionPath}/versions`)).json(),
  ).toMatchObject({
    versions: expect.arrayContaining([
      expect.objectContaining({
        name: "AP08 Orders acceptance layout",
        status: "archived",
      }),
    ]),
  });
  expect(
    await (await page.request.get(`${definitionPath}/active`)).json(),
  ).toMatchObject({ source: "standard" });
  expect(await (await page.request.get(fixture.orders)).json()).toEqual(
    original,
  );
  expect(domainWrites).toEqual([]);
});

test("clears rows and counts on failure and retries the authorized reader", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  const fixture = await enter(page);
  await page.goto(fixture.list);
  await expect(
    table(page).getByRole("button", { name: /^AP08-ORDER-/ }),
  ).toHaveCount(25);
  const isOrders = (url: URL) => url.pathname === fixture.orders;
  await page.route(isOrders, (route) =>
    route.fulfill({ status: 500, json: { error: "INTERNAL_ERROR" } }),
  );
  await submitSearch(page, "temporary local failure");
  await expect(
    table(page).getByText("Could not load orders.", { exact: true }),
  ).toBeVisible();
  await expect(
    table(page).getByRole("button", { name: /^AP08-ORDER-/ }),
  ).toHaveCount(0);
  await expect(
    page.getByText("1–25 of 126 orders", { exact: true }),
  ).toHaveCount(0);
  const statuses = page.getByRole("group", {
    name: "Order status",
    exact: true,
  });
  await expect(
    statuses.getByRole("button", { name: "All orders", exact: true }),
  ).toBeVisible();
  await expect(
    statuses.getByRole("button", { name: "All orders 0", exact: true }),
  ).toHaveCount(0);
  await page.unroute(isOrders);
  await table(page)
    .getByRole("button", { name: "Try again", exact: true })
    .click();
  await expect(
    page.getByText("No orders found", { exact: true }),
  ).toBeVisible();
  await page.route(isOrders, (route) =>
    route.fulfill({ status: 404, json: { error: "MODULE_DISABLED" } }),
  );
  await submitSearch(page, "");
  await expect(
    table(page).getByText("The order list is unavailable to you.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    table(page).getByRole("button", { name: "Try again", exact: true }),
  ).toHaveCount(0);
});

test("falls back when only the active Studio layout request fails", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  const fixture = await enter(page);
  const studioTable = `${fixture.api}/studio/tables/${tableId}`;
  expect((await page.request.get(`${studioTable}/preferences`)).status()).toBe(
    200,
  );
  await page.route(
    (url) => url.pathname === `${studioTable}/active`,
    (route) =>
      route.fulfill({ status: 500, json: { error: "INTERNAL_ERROR" } }),
  );
  await page.goto(fixture.list);
  await expect(
    table(page).getByRole("button", { name: /^AP08-ORDER-/ }),
  ).toHaveCount(25);
  await expect(table(page).locator("[data-studio-table]")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Edit table layout" }),
  ).toHaveCount(0);
});

test("keeps the native worklist available with the reference or designer off", async ({
  page,
}) => {
  test.skip(mode !== "native" && mode !== "unlicensed");
  const fixture = await enter(page);
  await page.goto(fixture.list);
  await expect(
    table(page).getByRole("button", { name: /^AP08-ORDER-/ }),
  ).toHaveCount(25);
  const filters = page.getByRole("region", {
    name: "Order filters",
    exact: true,
  });
  await expect(
    filters.getByRole("searchbox", { name: searchName }),
  ).toBeVisible();
  await expect(
    filters.getByRole("group", { name: "Order status", exact: true }),
  ).toBeVisible();
  await expect(
    filters.getByRole("group", { name: "Order work groups", exact: true }),
  ).toBeVisible();
  const designer = await page.request.get(
    `${fixture.api}/studio/tables/${tableId}`,
  );
  expect([403, 404]).toContain(designer.status());
  const runtime = await page.request.get(
    `${fixture.api}/studio/tables/${tableId}/active`,
  );
  expect(runtime.status()).toBe(mode === "native" ? 404 : 200);
});
