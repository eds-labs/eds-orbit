import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const context = ".runtime/business-sidebar-browser.json";
test.skip(
  process.env.E2E_AP04_11 !== "1" || !existsSync(SEED) || !existsSync(context),
  "requires the isolated AP04.11 business-sidebar fixture",
);

function fixture() {
  return JSON.parse(readFileSync(context, "utf8")) as {
    projectId: string;
    viewer: { email: string; password: string };
  };
}

const stock = "/inventory?view=stock";
const shipping = "/logistics?view=shipments";

const destinations = {
  Inventory: [
    ["warehouse-overview", "Warehouse overview", "/inventory/warehouses?view=overview"],
    ["warehouses", "Warehouses and locations", "/inventory/warehouses"],
    ["stock-overview", "Stock overview", stock],
    ["stock-movements", "Stock movements", stock + "&stockOperation=movements"],
    ["replenishment", "Replenishment", stock + "&stockOperation=replenishment"],
    ["goods-receipts", "Goods receipts", "/purchasing/orders?view=receipts"],
    ["pick-lists", "Pick lists", "/sales/orders?view=pick-lists"],
    ["stock-transfers", "Stock transfers", stock + "&stockOperation=transfers"],
    ["stock-counts", "Stock counts", stock + "&stockOperation=counts"],
  ],
  Shipping: [
    ["shipping-dashboard", "Dashboard", "/logistics?view=dashboard"],
    ["shipments", "Shipments", shipping],
  ],
  Settings: [
    ["shipping-methods", "Shipping methods", "/logistics?view=methods"],
    ["shipping-prices", "Shipping costs", "/logistics?view=prices"],
    ["shipping-rules", "Shipping rules and zones", "/logistics?view=rules"],
    ["shipping-classes", "Shipping classes", "/logistics?view=classes"],
    ["shipping-carriers", "Carriers", "/logistics?view=carriers"],
    ["shipping-accounts", "Carrier accounts", "/logistics?view=accounts"],
    ["shipping-senders", "Sender profiles", "/logistics?view=senders"],
    ["shipping-packaging", "Packaging", "/logistics?view=packaging"],
  ],
} as const;

const tree = (page: Page, name = "ERP navigation") =>
  page.getByRole("navigation", { name, exact: true });

async function expand(navigation: ReturnType<Page["getByRole"]>, label: string) {
  const button = navigation.getByRole("button", { name: label, exact: true });
  await expect(button).toBeVisible();
  if ((await button.getAttribute("aria-expanded")) === "false")
    await button.press("Enter");
}

function deepLink(project: string, route: string, view: string) {
  return project + route + (route.includes("?") ? "&" : "?") + "erpView=" + view;
}

test("owner uses scoped warehouse and shipping workspaces in English and German", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const project = `/p/${fixture().projectId}`;
  const erp = project + "/erp";
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto(erp);

  for (const [label, items] of Object.entries(destinations)) {
    if (label === "Settings") await expand(tree(page), "Shipping");
    await expand(tree(page), label);
    for (const [id, caption, route] of items) {
      const href = deepLink(project, route, id);
      await expect(tree(page).locator(`a[href="${href}"]`))
        .toHaveAccessibleName(caption);
    }
  }

  await tree(page)
    .getByRole("button", { name: "Add Stock transfers to favorites", exact: true })
    .press("Enter");
  await expand(tree(page), "Favorites");
  const saved = () =>
    tree(page).getByRole("list", { name: "Personal favorites", exact: true })
      .getByRole("link", { name: "Stock transfers", exact: true });
  const transfers = deepLink(project, stock + "&stockOperation=transfers", "stock-transfers");
  await expect(saved()).toHaveAttribute("href", transfers);
  await page.reload();
  await expand(tree(page), "Favorites");
  await saved().press("Enter");
  await expect(page).toHaveURL(new URL(transfers, page.url()).href);
  await expect(
    tree(page)
      .getByRole("link", { name: "Stock transfers", exact: true })
      .and(tree(page).locator('[aria-current="page"]')),
  ).toBeVisible();

  for (const [area, label] of [
    ["Inventory", "Warehouse overview"],
    ["Inventory", "Stock movements"],
    ["Inventory", "Replenishment"],
    ["Inventory", "Stock counts"],
    ["Inventory", "Goods receipts"],
    ["Inventory", "Pick lists"],
    ["Settings", "Shipping methods"],
    ["Settings", "Shipping costs"],
    ["Settings", "Shipping rules and zones"],
    ["Settings", "Shipping classes"],
    ["Settings", "Carriers"],
    ["Settings", "Carrier accounts"],
    ["Settings", "Sender profiles"],
    ["Settings", "Packaging"],
  ] as const) {
    if (area === "Settings") await expand(tree(page), "Shipping");
    await expand(tree(page), area);
    await tree(page).getByRole("link", { name: label, exact: true }).click();
    await expect(page.getByRole("heading", { name: label, exact: true, level: 1 }))
      .toBeVisible();
  }

  await page.goto(project + stock);
  await expect(tree(page).getByRole("link", { name: "Stock overview", exact: true }))
    .toHaveAttribute("aria-current", "page");
  await page.goto(project + shipping);
  await expect(tree(page).getByRole("link", { name: "Shipments", exact: true }))
    .toHaveAttribute("aria-current", "page");

  await page.goto(erp);
  const stockCard = page.getByRole("region", { name: "Stock operations", exact: true });
  const shippingCard = page.getByRole("region", { name: "Shipment operations", exact: true });
  await expect(stockCard.getByRole("link", { name: "Go to overview", exact: true }))
    .toHaveAttribute("href", deepLink(project, stock, "stock-overview"));
  await expect(shippingCard.getByRole("link", { name: "Go to overview", exact: true }))
    .toHaveAttribute("href", deepLink(project, shipping, "shipments"));
  await expect(shippingCard.getByRole("link", { name: "Customer returns", exact: true }))
    .toBeVisible();
  await page.goto(project + "/dashboard/erp.inventory");
  await expect(stockCard).toBeVisible();
  await expect(shippingCard).toHaveCount(0);
  await page.goto(project + "/dashboard/erp.logistics");
  await expect(shippingCard).toBeVisible();
  await expect(stockCard).toHaveCount(0);

  await page.evaluate(() => localStorage.setItem("orbit.locale", "de"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(erp);
  const mobile = page.getByRole("button", { name: "ERP-Menü", exact: true });
  await mobile.press("Enter");
  const dialog = page.getByRole("dialog", { name: "ERP-Navigation", exact: true });
  await expect(dialog).toBeVisible();
  await expand(dialog, "Lager");
  await expect(dialog.getByRole("link", { name: "Wareneingang", exact: true })).toBeVisible();
  await expand(dialog, "Versand");
  await expand(dialog, "Einstellungen");
  await expect(dialog.getByRole("link", { name: "Versandkonten", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(mobile).toBeFocused();
  await page.locator('[data-widget-id="logistics.shipment-operations"]').scrollIntoViewIfNeeded();
  await expect(page.getByRole("region", { name: "Versandbetrieb", exact: true })).toBeVisible();
  await expect.poll(() =>
    page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
});

test("viewer cannot open warehouse operations or see operational widgets", async ({ page }) => {
  const { projectId, viewer } = fixture();
  const project = `/p/${projectId}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, viewer);
  await page.goto(project + "/erp");
  await expect(tree(page)).toBeVisible();
  await expect(tree(page).getByRole("button", { name: "Inventory", exact: true }))
    .toHaveCount(0);
  await expect(tree(page).getByRole("button", { name: "Shipping", exact: true }))
    .toHaveCount(0);
  await expect(page.getByRole("region", { name: "Stock operations", exact: true }))
    .toHaveCount(0);
  await expect(page.getByRole("region", { name: "Shipment operations", exact: true }))
    .toHaveCount(0);
  for (const path of ["/inventory/operation-summary", "/finance/shipping/operation-summary"]) {
    expect((await page.request.get(`/api/projects/${projectId}${path}`)).status()).toBe(403);
  }
});
