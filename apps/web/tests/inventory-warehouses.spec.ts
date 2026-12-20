import { existsSync, readFileSync } from "node:fs";
import { test, expect } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import type { WarehouseCatalog } from "../src/modules/inventory/warehouse-api";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs the isolated Orbit shell and synthetic Inventory project",
);

test("manages a warehouse and stable location on mobile, then filters stock by ID", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = `/p/${projectId}/inventory`;
  const api = `/api/projects/${projectId}/inventory`;
  const warehouseCode = `WH-${Date.now()}`;
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.goto(`${path}/warehouses`);

  await expect(
    page.getByRole("heading", { name: "Warehouses and locations" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Create warehouse", exact: true })
    .press("Enter");
  const warehouseDialog = page.getByRole("dialog", {
    name: "Create warehouse",
  });
  await warehouseDialog.getByLabel("Code", { exact: true }).fill(warehouseCode);
  await warehouseDialog
    .getByLabel("Name", { exact: true })
    .fill("Browser warehouse");
  await warehouseDialog.getByLabel("Site", { exact: true }).fill("Test site");
  await warehouseDialog
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await expect(warehouseDialog).toBeHidden();

  await page
    .getByRole("button", { name: "Create location", exact: true })
    .click();
  const locationDialog = page.getByRole("dialog", { name: "Create location" });
  await locationDialog.getByLabel("Code", { exact: true }).fill("RACK-A");
  await locationDialog.getByLabel("Name", { exact: true }).fill("Upper shelf");
  await locationDialog
    .getByRole("combobox", { name: "Zone", exact: true })
    .selectOption("picking");
  const locationResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`${api}/warehouses/`) &&
      response.url().endsWith("/locations") &&
      response.request().method() === "POST",
  );
  await locationDialog
    .getByRole("button", { name: "Save", exact: true })
    .click();
  const response = await locationResponse;
  expect(response.ok()).toBe(true);
  const catalog = (await response.json()) as WarehouseCatalog;
  const warehouse = catalog.warehouses.find(
    ({ code }) => code === warehouseCode,
  )!;
  const location = catalog.locations.find(
    ({ warehouseId, code }) =>
      warehouseId === warehouse.id && code === "RACK-A",
  )!;
  await expect(locationDialog).toBeHidden();
  const tree = page.getByRole("navigation", { name: "Location hierarchy" });
  await expect(
    tree.getByRole("button", { name: "RACK-A · Upper shelf" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page
    .getByRole("button", { name: "Set as default location", exact: true })
    .click();
  await expect(
    page.locator("dd").filter({ hasText: /^Upper shelf$/ }),
  ).toBeVisible();

  if (process.env.E2E_AP04_STUDIO === "1") {
    await page.setViewportSize({ width: 1440, height: 900 });
    const warehouses = page.locator(
      '[data-studio-table="inventory.warehouses.warehouse"]',
    );
    await expect(warehouses).toBeVisible();
    const customize = page
      .getByRole("button", { name: "Customize columns", exact: true })
      .first();
    await customize.click();
    const columns = page.getByRole("dialog", { name: "Customize columns" });
    await columns
      .getByRole("checkbox", { name: "Type", exact: true })
      .uncheck();
    await columns
      .getByRole("button", { name: "Save personal changes", exact: true })
      .click();
    await expect(
      warehouses.getByRole("columnheader", { name: "Type", exact: true }),
    ).toHaveCount(0);
    await customize.click();
    await columns
      .getByRole("button", { name: "Reset columns", exact: true })
      .click();
    await columns
      .getByRole("button", { name: "Save personal changes", exact: true })
      .click();
    await expect(
      warehouses.getByRole("columnheader", { name: "Type", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Edit warehouse", exact: true }),
    ).toBeVisible();
  }

  const newArticle = await page.request.post(`${api}/articles`, {
    headers: { origin: new URL(page.url()).origin },
    data: {
      sku: warehouseCode,
      name: "Warehouse test SKU",
      baseUnitCode: "piece",
      activate: true,
    },
  });
  expect(newArticle.ok(), await newArticle.text()).toBe(true);
  const article = (await newArticle.json()) as { id: string };
  const newPosition = await page.request.post(
    `${api}/articles/${article.id}/positions`,
    {
      headers: { origin: new URL(page.url()).origin },
      data: { locationId: location.id },
    },
  );
  expect(newPosition.ok(), await newPosition.text()).toBe(true);

  await page
    .getByRole("link", { name: "Show location stock", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`locationId=${location.id}`));
  await expect(page.getByRole("combobox", { name: "Warehouse", exact: true })).toHaveValue(
    warehouse.id,
  );
  await expect(
    page.getByRole("combobox", { name: "Warehouse location", exact: true }),
  ).toHaveValue(location.id);
  await expect(
    page.getByRole("button", { name: `${warehouseCode} · Warehouse test SKU` }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("combobox", { name: "Warehouse location", exact: true }),
  ).toHaveValue(location.id);
});
