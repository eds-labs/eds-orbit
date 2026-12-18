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
    name: "Sales navigation",
    exact: true,
  });
}

function link(page: Page, name: string) {
  return navigation(page).getByRole("link", { name, exact: true });
}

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
  await erp.getByRole("link", { name: "Cockpit", exact: true }).press("Enter");
  await expect(page.getByTestId("sales-cockpit")).toBeVisible();
  await expect(link(page, "Cockpit")).toHaveAttribute("aria-current", "page");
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
  const chooser = page.getByRole("button", {
    name: "Sales navigation",
    exact: true,
  });
  await expect(navigation(page)).toBeHidden();
  await chooser.press("Enter");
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
  await expect(recipient).toHaveValue("Synthetic recipient");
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
  for (const [label, view] of [
    ["Customer returns", "returns"],
    ["Shipments", "shipments"],
  ] as const) {
    await link(page, label).click();
    await expect(page).toHaveURL(
      new RegExp("/logistics\\?view=" + view + "&erpView="),
    );
    await expect(
      page.getByRole("heading", { name: label, exact: true }),
    ).toBeVisible();
    await page.goBack();
    await expect(link(page, "Cockpit")).toBeVisible();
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
  await page.route("**/erp-favorites", (route) => route.abort(), { times: 1 });
  await page.reload();
  await expect(
    navigation(page).getByText("Favorites could not be loaded."),
  ).toBeVisible();
  await expect(link(page, "Orders")).toHaveCount(0);
  await expect(
    page.getByRole("navigation", { name: "Order status" }),
  ).toBeVisible();
  await navigation(page).getByRole("button", { name: "Try again" }).click();
  await expect(link(page, "Orders")).toHaveAttribute("aria-current", "page");
  await expect(
    navigation(page).getByRole("navigation", { name: "Order status" }),
  ).toBeVisible();
});
