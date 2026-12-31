import { expectSalesCustomer } from "./ap08-search-helpers";
import { existsSync, readFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import { body, fixture, mutate } from "./ap08-invoice-helpers";

test.skip(
  !process.env.E2E_AP08_MODE || !existsSync(SEED),
  "needs the isolated AP08 fixture",
);

function navigation(page: Page) {
  return page.getByRole("navigation", {
    name: "ERP navigation",
    exact: true,
  });
}

function link(page: Page, name: string) {
  return navigation(page).getByRole("link", { name, exact: true });
}

const menu = (page: Page) =>
  page.getByRole("button", { name: "ERP menu", exact: true });
const drawer = (page: Page) =>
  page.getByRole("dialog", { name: "ERP navigation", exact: true });

async function openArea(page: Page, name: string) {
  const button = navigation(page).getByRole("button", { name, exact: true });
  await expect(button).toBeVisible();
  if ((await button.getAttribute("aria-expanded")) === "false")
    await button.click();
}

test("switches from one fixed ERP sidebar to an overlay at 900 px", async ({
  page,
}) => {
  const { sales } = fixture();
  await page.setViewportSize({ width: 901, height: 900 });
  await signIn(page);
  await page.goto(sales + "/orders?erpView=sales-orders");
  const workspace = page.getByRole("navigation", {
    name: "Workspace",
    exact: true,
  });
  const switcher = page.getByRole("button", {
    name: "Switch Orbit area",
    exact: true,
  });
  const table = page.getByTestId("sales-orders-table");
  await expect(table).toBeVisible();
  await expect(navigation(page)).toHaveCount(1);
  await expect(link(page, "Orders")).toHaveAttribute("aria-current", "page");
  await expect(workspace).toBeHidden();
  await expect(menu(page)).toBeHidden();
  const workspaceFrame = page.locator(".erp-shell > .workspace");
  expect((await workspaceFrame.boundingBox())?.x).toBe(0);
  const desktopTable = await table.boundingBox();

  await switcher.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Switch Orbit area", exact: true }),
  ).toBeVisible();
  await expect(
    workspace.getByRole("link", { name: "ERP dashboard", exact: true }),
  ).toBeVisible();
  await expect(navigation(page)).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(switcher).toBeFocused();
  await expect(navigation(page)).toBeVisible();

  await page.setViewportSize({ width: 900, height: 900 });
  await expect(navigation(page)).toBeHidden();
  await expect(menu(page)).toHaveAttribute("aria-expanded", "false");
  expect((await workspaceFrame.boundingBox())?.x).toBe(0);
  await expect(
    page.getByRole("combobox", { name: "Order status", exact: true }),
  ).toBeVisible();
  const filterToolbar = page.getByRole("region", {
    name: "Order filters",
    exact: true,
  });
  await expect(
    filterToolbar.getByRole("searchbox", { name: "Search orders" }),
  ).toBeVisible();
  await expect(table.getByRole("row").nth(1)).toBeVisible();
  const narrowTable = await table.boundingBox();
  expect(narrowTable!.x).toBeLessThan(desktopTable!.x);
  expect(narrowTable!.width).toBeGreaterThan(desktopTable!.width);
  await menu(page).press("Enter");
  await expect(drawer(page)).toBeVisible();
  await expect(
    page.locator('button[aria-controls="erp-navigation"]'),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(navigation(page)).toHaveCount(1);
  await expect(
    drawer(page).getByRole("button", { name: "Close ERP menu", exact: true }),
  ).toBeFocused();
  const overlayTable = await table.boundingBox();
  expect(overlayTable).toEqual(narrowTable);
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toBeHidden();
  await expect(menu(page)).toBeFocused();

  await menu(page).press("Enter");
  await link(page, "Delivery notes").press("Enter");
  await expect(page).toHaveURL(sales + "/deliveries?erpView=sales-deliveries");
  await expect(page.getByTestId("sales-deliveries-table")).toBeVisible();
  await expect(drawer(page)).toBeHidden();
  await expect(menu(page)).toHaveAttribute("aria-expanded", "false");
});

test("opens only the cockpit, switches document lists and reopens a persisted favorite", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const { sales, api, customerId } = fixture();
  const project = sales.replace(/\/sales$/, "");
  const favorites = api.replace(/\/finance\/sales$/, "/erp-favorites");
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const overview: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === api) overview.push(r.method());
  });
  await page.goto(project + "/erp");
  const erp = page.getByRole("navigation", {
    name: "ERP navigation",
    exact: true,
  });
  const area = erp.getByRole("button", { name: "Sales", exact: true });
  await expect(area).toBeVisible();
  if ((await area.getAttribute("aria-expanded")) !== "true") await area.click();
  await erp.getByRole("link", { name: "Sales cockpit", exact: true }).press("Enter");
  await expect(page.getByTestId("sales-cockpit")).toBeVisible();
  await expect(link(page, "Sales cockpit")).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("Create offer", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Orders", exact: true }),
  ).toHaveCount(1);
  expect(overview).toEqual([]);

  for (const [label, key] of [
    ["Offers", "offers"],
    ["Orders", "orders"],
    ["Delivery notes", "deliveries"],
    ["Invoices", "invoices"],
  ] as const) {
    await link(page, label).press("Enter");
    await expect(link(page, label)).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId(`sales-${key}-table`)).toBeVisible();
    await expect(navigation(page).locator("a[aria-current=page]")).toHaveCount(
      1,
    );
  }
  await page.goBack();
  await expect(link(page, "Delivery notes")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await link(page, "Backlog & clarification").click();
  await expect(page.getByTestId("sales-backlog-table")).toBeVisible();
  const star = navigation(page).getByRole("button", {
    name: "Add Invoices to favorites",
    exact: true,
  });
  const remove = navigation(page).getByRole("button", {
    name: "Remove Invoices from favorites",
    exact: true,
  });
  const saved = async () =>
    (
      await body<{ items: { targetId: string }[] }>(
        await page.request.get(favorites),
      )
    ).items.map((item) => item.targetId);
  const initial = await saved();
  try {
    if (!initial.includes("sales-invoices")) await star.click();
    await expect(remove).toBeVisible();
    await expect.poll(saved).toContain("sales-invoices");
    await page.reload();
    const group = navigation(page).getByRole("button", {
      name: "Favorites",
      exact: true,
    });
    await expect(group).toBeVisible();
    if ((await group.getAttribute("aria-expanded")) !== "true")
      await group.click();
    await navigation(page)
      .getByRole("list", { name: "Personal favorites" })
      .getByRole("link", { name: "Invoices", exact: true })
      .click();
    await expect(page).toHaveURL(sales + "/invoices?erpView=sales-invoices");
    await expect(page.getByTestId("sales-invoices-table")).toBeVisible();
    await expect(navigation(page).locator("a[aria-current=page]")).toHaveText([
      "Invoices",
    ]);
  } finally {
    if (
      !initial.includes("sales-invoices") &&
      (await saved()).includes("sales-invoices")
    ) {
      await remove.click();
      await expect.poll(saved).toEqual(initial);
    }
  }
  await page.setViewportSize({ width: 320, height: 900 });
  const chooser = menu(page);
  await expect(navigation(page)).toBeHidden();
  await chooser.press("Enter");
  await expect(drawer(page)).toBeVisible();
  await link(page, "Sales operations").press("Enter");
  await expect(chooser).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("Create offer", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Release issuer details", { exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("sales-cockpit")).toHaveCount(0);
  expect(overview).toContain("GET");
  await page.goto(sales + "?customer=" + customerId);
  await expectSalesCustomer(
    page
      .getByRole("form", { name: "offer", exact: true })
      .getByRole("combobox", { name: "Customer", exact: true }),
    customerId,
  );
  await expect(page).toHaveURL(/offerDraft=/);
  const recipient = page.getByLabel("Recipient name", { exact: true });
  await recipient.fill("Synthetic recipient");
  await chooser.click();
  await link(page, "Orders").click();
  await page
    .getByRole("dialog", { name: "Unsaved changes" })
    .getByRole("button", { name: "Keep editing" })
    .click();
  await expect(drawer(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toBeHidden();
  await expect(recipient).toHaveValue("Synthetic recipient");
});

test("keeps the Orders filters above the table in Favorites and in the regular ERP tree", async ({
  page,
}) => {
  const { sales } = fixture();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto(sales + "/orders?erpView=sales-orders");
  const filters = page.getByRole("region", {
    name: "Order filters",
    exact: true,
  });
  const search = filters.getByRole("searchbox", { name: "Search orders" });
  const status = filters.getByRole("group", {
    name: "Order status",
    exact: true,
  });
  const table = page.getByTestId("sales-orders-table");
  const tree = navigation(page);
  const favorite = (name: string) =>
    tree.getByRole("button", { name, exact: true });
  const add = favorite("Add Orders to favorites");
  const remove = favorite("Remove Orders from favorites");
  const assertPlacement = async () => {
    await expect(filters).toBeVisible();
    await expect(
      page.getByRole("searchbox", { name: "Search orders" }),
    ).toHaveCount(1);
    await expect(search).toBeVisible();
    await expect(status).toBeVisible();
    await expect(
      tree.getByRole("group", { name: /Order (status|work groups)/ }),
    ).toHaveCount(0);
    await expect(
      tree.getByRole("searchbox", { name: "Search orders" }),
    ).toHaveCount(0);
    expect((await filters.boundingBox())!.y).toBeLessThan(
      (await table.boundingBox())!.y,
    );
  };
  await expect(link(page, "Orders")).toBeVisible();
  await expect(add).toBeVisible();
  await assertPlacement();
  try {
    await add.press("Enter");
    await expect(remove).toBeVisible();
    await openArea(page, "Favorites");
    const favoriteLink = tree
      .getByRole("list", { name: "Personal favorites" })
      .getByRole("link", { name: "Orders", exact: true });
    await favoriteLink.click();
    await expect(favoriteLink).toBeVisible();
    await assertPlacement();
  } finally {
    if (await remove.isVisible()) await remove.click();
    await expect(add).toBeVisible();
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(menu(page)).toHaveAttribute("aria-expanded", "false");
  await expect(search).toBeInViewport();
  const narrowStatus = filters.getByRole("combobox", {
    name: "Order status",
    exact: true,
  });
  const narrowGroup = filters.getByRole("combobox", {
    name: "Order work group",
    exact: true,
  });
  await expect(narrowStatus).toBeInViewport();
  await expect(narrowGroup).toBeInViewport();
  await narrowStatus.selectOption("open");
  await narrowGroup.selectOption("awaiting_delivery");
  await expect(narrowStatus).toHaveValue("open");
  await expect(narrowGroup).toHaveValue("awaiting_delivery");
  await expect(menu(page)).toHaveAttribute("aria-expanded", "false");
  await expect(
    page.getByRole("dialog", { name: "ERP navigation" }),
  ).toHaveCount(0);
});

test("resolves Logistics through the live project and role gates", async ({
  page,
  browser,
}) => {
  test.skip(
    process.env.E2E_AP08_RETURNS !== "1" ||
      process.env.E2E_AP08_MODE !== "studio",
  );
  const { sales, api } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/, "");
  const { editor } = JSON.parse(readFileSync(SEED, "utf8")) as {
    editor: { id: string; email: string; password: string };
  };
  await signIn(page);
  await page.goto(sales);
  for (const [area, label, view] of [
    ["Returns", "Customer returns", "returns"],
    ["Shipping", "Shipments", "shipments"],
  ] as const) {
    await openArea(page, area);
    await link(page, label).click();
    await expect(page).toHaveURL(
      new RegExp("/logistics\\?view=" + view + "&erpView="),
    );
    await expect(
      page.getByRole("heading", { name: label, exact: true }),
    ).toBeVisible();
    await page.goBack();
    await expect(link(page, "Sales cockpit")).toBeVisible();
  }
  async function checkHidden(user: Page) {
    await user.goto(sales + "/orders");
    await expect(link(user, "Orders")).toHaveAttribute("aria-current", "page");
    await expect(link(user, "Shipments")).toHaveCount(0);
    await expect(link(user, "Customer returns")).toHaveCount(0);
    const targets = await body<{ availableTargetIds: string[] }>(
      await user.request.get(projectApi + "/erp-favorites"),
    );
    expect(targets.availableTargetIds).not.toContain("shipments");
    expect(targets.availableTargetIds).not.toContain("customer-returns");
  }
  const member = projectApi + "/members/" + editor.id;
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    await body(
      await mutate(
        page,
        member,
        { role: "editor", moduleRoles: { logistics: "none" } },
        "PUT",
      ),
    );
    const user = await context.newPage();
    await signIn(user, editor);
    await checkHidden(user);
  } finally {
    await context.close();
    await body(
      await mutate(
        page,
        member,
        { role: "editor", moduleRoles: { logistics: null } },
        "PUT",
      ),
    );
  }
  const modulePath = projectApi + "/modules/logistics";
  await body(await mutate(page, modulePath, { enabled: false }, "PUT"));
  try {
    await checkHidden(page);
  } finally {
    await body(await mutate(page, modulePath, { enabled: true }, "PUT"));
  }
  await page.reload();
  await openArea(page, "Shipping");
  await expect(link(page, "Shipments")).toBeVisible();
});

test("offers a retry when a collapsed favorites group cannot load the authorized tree", async ({
  page,
}) => {
  const { sales } = fixture();
  await signIn(page);
  await page.goto(sales + "/orders");
  const group = navigation(page).getByRole("button", {
    name: "Favorites",
    exact: true,
  });
  await expect(group).toBeVisible();
  if ((await group.getAttribute("aria-expanded")) === "true")
    await group.click();
  await page.route("**/erp-favorites", (route) => route.abort());
  await page.reload();
  await expect(
    navigation(page).getByText("Favorites could not be loaded."),
  ).toBeVisible();
  await expect(link(page, "Orders")).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Order status" })).toBeVisible();
  await page.unroute("**/erp-favorites");
  await navigation(page).getByRole("button", { name: "Try again" }).click();
  await expect(link(page, "Orders")).toHaveAttribute("aria-current", "page");
  await expect(
    page
      .getByRole("region", { name: "Order filters", exact: true })
      .getByRole("group", { name: "Order status", exact: true }),
  ).toBeVisible();
  await expect(
    navigation(page).getByRole("group", { name: "Order status", exact: true }),
  ).toHaveCount(0);
});
