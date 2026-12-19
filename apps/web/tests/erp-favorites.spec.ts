import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const contextFixture = ".runtime/business-sidebar-browser.json";
test.skip(
  process.env.E2E_ERP_FAVORITES !== "1" ||
    !existsSync(SEED) ||
    !existsSync(contextFixture),
  "requires the isolated business-sidebar fixture with Home Widgets enabled",
);

const fixture = () =>
  JSON.parse(readFileSync(contextFixture, "utf8")) as {
    projectId: string;
    secondProjectId: string;
  };
const dashboard = (page: Page) =>
  page.getByRole("region", { name: "Quick access", exact: true });
const tree = (page: Page) =>
  page.getByRole("navigation", { name: "ERP navigation", exact: true });
const favoriteList = (container: ReturnType<Page["getByRole"]>) =>
  container.getByRole("list", { name: "Personal favorites", exact: true });
const toggle = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function openDisclosure(
  container: ReturnType<Page["getByRole"]>,
  name: string,
) {
  const button = container.getByRole("button", { name, exact: true });
  if ((await button.getAttribute("aria-expanded")) === "false")
    await button.press("Enter");
}

async function resetFavorites(page: Page, projectId: string) {
  const path = `/api/projects/${projectId}/erp-favorites`;
  const headers = { origin: new URL(page.url()).origin };
  const response = await page.request.get(path);
  expect(response.ok()).toBe(true);
  let { revision, items } = (await response.json()) as {
    revision: number;
    items: Array<{ id: string }>;
  };
  for (const { id } of items) {
    const removed = await page.request.patch(path, {
      headers,
      data: { action: "remove", id, revision },
    });
    expect(removed.ok()).toBe(true);
    revision = (await removed.json()).revision;
  }
}

test("shares favorites in the tree, ERP dashboard and selected project widget", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(150_000);
  const { projectId, secondProjectId } = fixture();
  const project = `/p/${projectId}`;
  const erp = `${project}/erp`;
  const quick = dashboard(page);
  const quickList = favoriteList(quick);
  const treeList = favoriteList(tree(page));
  const articles = `${project}/inventory?erpView=articles`;
  const stockOverview = `${project}/inventory?view=stock&erpView=stock-overview`;
  const favoritesEndpoint = `/api/projects/${projectId}/erp-favorites`;

  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await resetFavorites(page, projectId);
  const layoutPath = `/api/projects/${projectId}/home-layout`;
  const layout = await page.request.get(layoutPath);
  expect(layout.ok()).toBe(true);
  const { revision } = await layout.json();
  const reset = await page.request.put(layoutPath, {
    headers: { origin: new URL(page.url()).origin },
    data: { revision, widgets: null },
  });
  expect(reset.ok()).toBe(true);
  await page.goto(erp);
  await expect(quick.getByText(/Use the star beside/)).toBeVisible();
  await openDisclosure(tree(page), "Articles & categories");
  await tree(page)
    .getByRole("button", { name: "Add Article management to favorites", exact: true })
    .press("Enter");
  await expect(
    quickList.getByRole("link", { name: "Article management", exact: true }),
  ).toHaveAttribute("href", articles);
  await openDisclosure(tree(page), "Favorites");
  await expect(
    treeList.getByRole("link", { name: "Article management", exact: true }),
  ).toHaveAttribute("href", articles);

  await quickList.getByRole("link", { name: "Article management", exact: true }).click();
  await expect(page).toHaveURL(articles);
  const pageHead = page
    .locator(".page-head")
    .filter({ has: page.getByRole("heading", { level: 1 }) })
    .first();
  await expect(
    pageHead.getByRole("button", {
      name: "Remove Article management from favorites",
      exact: true,
    }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(page).toHaveURL(erp);
  await page.goForward();
  await expect(page).toHaveURL(articles);
  const search = page.getByLabel("Search articles", { exact: true });
  await search.fill("an extra local favorite filter");
  await search.press("Enter");
  await expect(page).toHaveURL(articles);
  await treeList.getByRole("link", { name: "Article management", exact: true }).click();
  await expect(search).toHaveValue("");

  await pageHead
    .getByRole("button", { name: "Create item", exact: true })
    .click();
  const create = page.getByRole("dialog", { name: "Create item", exact: true });
  const sku = `FAV-${Date.now()}`;
  await create.getByLabel("SKU", { exact: true }).fill(sku);
  await create
    .getByLabel("Name", { exact: true })
    .fill("Synthetic favorite navigation article");
  await create.getByRole("button", { name: "Save item", exact: true }).click();
  await page.getByRole("tab", { name: "Master data", exact: true }).click();
  const draft = page.getByRole("textbox", { name: "Name", exact: true });
  await draft.fill("Retained unsaved favorite navigation edit");
  await treeList.getByRole("link", { name: "Article management", exact: true }).click();
  const confirm = page.getByRole("dialog", {
    name: "Unsaved changes",
    exact: true,
  });
  await expect(confirm).toBeVisible();
  await confirm
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await expect(draft).toHaveValue("Retained unsaved favorite navigation edit");
  await treeList.getByRole("link", { name: "Article management", exact: true }).click();
  await confirm.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(page).toHaveURL(articles);

  await openDisclosure(tree(page), "Inventory");
  await tree(page)
    .getByRole("link", { name: "Stock overview", exact: true })
    .click();
  await expect(page).toHaveURL(stockOverview);
  await pageHead
    .getByRole("button", {
      name: "Add Stock overview to favorites",
      exact: true,
    })
    .click();
  await expect(
    treeList.getByRole("link", { name: "Stock overview", exact: true }),
  ).toBeVisible();
  await toggle(page, "Workspace context").click();
  await expect(tree(page)).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^All articles/ }),
  ).toBeVisible();
  await toggle(page, "Hide workspace context").click();
  await expect(
    page.getByRole("button", { name: /^All articles/ }),
  ).toBeHidden();
  await search.fill(sku);
  await search.press("Enter");
  const row = page.getByRole("button", {
    name: `${sku} · Synthetic favorite navigation article`,
    exact: true,
  });
  await row.click();
  await page
    .getByRole("link", { name: "Open article details", exact: true })
    .click();
  await page
    .getByRole("link", { name: "Back to article list", exact: true })
    .click();
  await expect(page).toHaveURL(stockOverview);
  await expect(search).toHaveValue(sku);
  await expect(row).toBeVisible();
  await row.click();
  await page
    .getByRole("link", { name: "Open article details", exact: true })
    .click();
  await expect(page.getByRole("heading", {
    name: "Synthetic favorite navigation article",
    exact: true,
    level: 1,
  })).toBeVisible();
  await treeList
    .getByRole("link", { name: "Stock overview", exact: true })
    .click();
  await expect(page).toHaveURL(stockOverview);
  await expect(search).toHaveValue("");

  await page.goto(erp);
  await expect(quickList.getByRole("link").first()).toHaveAccessibleName(
    "Article management",
  );
  await expect(quickList.getByRole("link").last()).toHaveAccessibleName(
    "Stock overview",
  );

  const options = quickList.getByRole("button", {
    name: "Actions for Stock overview",
    exact: true,
  });
  await options.press("Enter");
  await quickList
    .getByRole("button", { name: "Rename", exact: true })
    .press("Enter");
  const rename = page.getByRole("dialog", {
    name: "Rename favorite",
    exact: true,
  });
  const personalName = "Stock operations across all warehouse locations";
  await rename.getByLabel("Personal name", { exact: true }).fill(personalName);
  await rename
    .getByRole("button", { name: "Save", exact: true })
    .press("Enter");
  await expect(rename).toHaveCount(0);
  await expect(
    quickList.getByRole("link", { name: personalName, exact: true }),
  ).toBeVisible();
  await expect(
    treeList.getByRole("link", { name: personalName, exact: true }),
  ).toBeVisible();
  await quickList
    .getByRole("button", { name: `Actions for ${personalName}`, exact: true })
    .press("Enter");
  await quickList
    .getByRole("button", { name: "Move up", exact: true })
    .press("Enter");
  await expect(quickList.getByRole("link").first()).toHaveAccessibleName(
    personalName,
  );
  await expect(treeList.getByRole("link").first()).toHaveAccessibleName(
    personalName,
  );

  await page.reload();
  await expect(quickList.getByRole("link").first()).toHaveAccessibleName(
    personalName,
  );
  await expect(treeList.getByRole("link").first()).toHaveAccessibleName(
    personalName,
  );
  for (const width of [320, 390, 760, 761, 900, 901, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    if (width <= 900) {
      const mobile = toggle(page, "ERP menu");
      await expect(tree(page)).toBeHidden();
      await mobile.press("Enter");
      await expect(
        page.getByRole("dialog", { name: "ERP navigation", exact: true }),
      ).toBeVisible();
      await expect(treeList.getByRole("link").first()).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath(`erp-favorites-menu-${width}.png`),
      });
      await page.keyboard.press("Escape");
      await expect(mobile).toBeFocused();
    } else {
      await expect(treeList.getByRole("link").first()).toBeVisible();
    }
    await expect(quickList.getByRole("link").first()).toHaveAccessibleName(
      personalName,
    );
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`erp-favorites-${width}.png`),
    });
  }

  // A new browser session uses the persisted order and labels.
  const secondSession = await browser.newContext({ baseURL });
  try {
    const otherPage = await secondSession.newPage();
    await signIn(otherPage);
    await otherPage.goto(erp);
    await expect(
      favoriteList(dashboard(otherPage)).getByRole("link").first(),
    ).toHaveAccessibleName(personalName);
  } finally {
    await secondSession.close();
  }

  // Change to another organization through the real project selector.
  const orbitSwitch = toggle(page, "Switch Orbit area");
  await orbitSwitch.click();
  await page.locator("#project").selectOption(secondProjectId);
  await expect(page).toHaveURL(`/p/${secondProjectId}/erp`);
  await expect(quick.getByText(/Use the star beside/)).toBeVisible();
  await orbitSwitch.click();
  await page.locator("#project").selectOption(projectId);
  await expect(quickList.getByRole("link").first()).toHaveAccessibleName(
    personalName,
  );

  // A failed save keeps the prior server state in both views.
  const matchFavorites = (url: URL) => url.pathname === favoritesEndpoint;
  await page.route(matchFavorites, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    await route.fulfill({
      status: 500,
      json: { error: { code: "INJECTED_TEST_FAILURE" } },
    });
  });
  await quickList
    .getByRole("button", { name: "Actions for Article management", exact: true })
    .press("Enter");
  await quickList
    .getByRole("button", { name: "Remove", exact: true })
    .press("Enter");
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "The favorite change could not be saved" }),
  ).toBeVisible();
  await expect(
    quickList.getByRole("link", { name: "Article management", exact: true }),
  ).toBeVisible();
  await expect(
    treeList.getByRole("link", { name: "Article management", exact: true }),
  ).toBeVisible();
  await page.unroute(matchFavorites);

  // An unavailable destination remains a removable favorite without a link.
  const headers = { origin: new URL(page.url()).origin };
  const setInventory = async (enabled: boolean) => {
    const response = await page.request.put(
      `/api/projects/${projectId}/modules/inventory`,
      { headers, data: { enabled } },
    );
    expect(response.ok()).toBe(true);
  };
  await setInventory(false);
  try {
    await page.reload();
    await expect(
      quickList.getByText("Not available", { exact: true }),
    ).toHaveCount(2);
    await expect(quickList.getByRole("link")).toHaveCount(0);
    await quickList
      .getByRole("button", { name: "Actions for Favorite", exact: true })
      .press("Enter");
    await quickList
      .getByRole("button", { name: "Remove", exact: true })
      .press("Enter");
    await expect(
      quickList.getByText("Not available", { exact: true }),
    ).toHaveCount(1);
  } finally {
    await setInventory(true);
  }
  await page.goto(articles);
  await expect(
    pageHead.getByRole("button", {
      name: "Add Article management to favorites",
      exact: true,
    }),
  ).toBeVisible();

  // The main dashboard includes the card only after the user picks it.
  await page.goto(project);
  await expect(quick).toHaveCount(0);
  await toggle(page, "Customize dashboard").click();
  await toggle(page, "Add widget").click();
  await page
    .getByRole("dialog", { name: "Widget catalog", exact: true })
    .getByRole("button", { name: /Add widget: ERP/i })
    .click();
  await toggle(page, "Save").click();
  await expect(quickList.getByRole("link").first()).toHaveAccessibleName(
    personalName,
  );
  await expect(quickList.getByRole("link").first()).toHaveAttribute(
    "href",
    stockOverview,
  );
  await quickList.getByRole("link").first().click();
  await expect(page).toHaveURL(stockOverview);

  await openDisclosure(tree(page), "Sales");
  await tree(page)
    .getByRole("button", {
      name: "Add Outgoing invoices to favorites",
      exact: true,
    })
    .click();
  const outgoing = treeList.getByRole("link", {
    name: "Outgoing invoices",
    exact: true,
  });
  const invoiceView = `${project}/finance/invoices?direction=receivable&erpView=outgoing-invoices`;
  await outgoing.click();
  await expect(page).toHaveURL(invoiceView);
  const direction = page.locator("#finance-invoices-direction");
  const status = page.locator("#finance-invoices-status");
  await expect(direction).toHaveValue("receivable");
  await status.selectOption("overdue");
  await expect(page).toHaveURL(`${invoiceView}&status=overdue`);
  await outgoing.click();
  await expect(page).toHaveURL(invoiceView);
  await expect(direction).toHaveValue("receivable");
  await expect(status).toHaveValue("");
  await openDisclosure(tree(page), "Procurement & suppliers");
  await tree(page)
    .getByRole("link", { name: "Incoming invoices", exact: true })
    .click();
  await expect(direction).toHaveValue("payable");
});
