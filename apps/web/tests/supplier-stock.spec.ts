import { existsSync } from "node:fs";
import type {
  RecordSupplierStock,
  SupplierStockReceipt,
} from "../../../packages/schemas/src/supplier-stock";
import { expect, test } from "./fixtures";
import { SEED } from "./settings-center-helpers";
import { prepareSupplier, reportTime } from "./supplier-stock-helpers";

test.skip(
  process.env.E2E_SUPPLIER_STOCK !== "1" || !existsSync(SEED),
  "requires the isolated Purchasing and Inventory fixture",
);

test("shows missing, stale and fresh supplier stock and recovers a saved zero report", async ({
  page,
}, testInfo) => {
  const { origin, row, physicalStock, source, supplierPath } =
    await prepareSupplier(page);
  const baseline = await physicalStock();
  const path = `${supplierPath}/stock-observations`;
  const dialog = page.getByRole("dialog", {
    name: "Report supplier stock",
    exact: true,
  });
  const save = dialog.getByRole("button", {
    name: "Save stock report",
    exact: true,
  });
  await expect(row.getByText("No report", { exact: true })).toBeVisible();
  await expect(
    row.getByText("Reported quantity 0 piece", { exact: true }),
  ).toHaveCount(0);

  await row.getByRole("button", { name: "Report stock", exact: true }).click();
  await dialog.getByLabel("Reported quantity").fill("12,5");
  await dialog.getByLabel("Purchasing unit").selectOption("piece");
  await dialog
    .getByLabel("Report time (local time)")
    .fill(await reportTime(page, 3));
  await save.click();
  await expect(row.getByText("Stale", { exact: true })).toBeVisible();
  await expect(
    row.getByText("Reported quantity 12.5 piece", { exact: true }),
  ).toBeVisible();
  await expect(row.getByText("3 days ago", { exact: false })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("supplier-stock-stale-1440.png"),
  });

  await page.getByText("Configure freshness limit", { exact: true }).click();
  await page.getByLabel("Freshness limit in minutes").fill("5760");
  await page
    .getByRole("button", { name: "Save freshness limit", exact: true })
    .click();
  await expect(row.getByText("Fresh", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Freshness limit saved.", { exact: true }),
  ).toBeVisible();

  // An older report is recorded as outdated without replacing the latest quantity.
  await row.getByRole("button", { name: "Report stock", exact: true }).click();
  await dialog.getByLabel("Reported quantity").fill("99");
  await dialog
    .getByLabel("Report time (local time)")
    .fill(await reportTime(page, 4));
  await save.click();
  await expect(
    page.getByText("A newer stock report is available. It remains current.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    row.getByText("Reported quantity 12.5 piece", { exact: true }),
  ).toBeVisible();

  let attempt: RecordSupplierStock | undefined;
  let committed: SupplierStockReceipt | undefined;
  await page.route(`**${path}`, async (route) => {
    if (route.request().method() !== "POST" || committed) {
      await route.fallback();
      return;
    }
    attempt = route.request().postDataJSON();
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    committed = await response.json();
    await route.abort("connectionreset");
  });
  await row.getByRole("button", { name: "Report stock", exact: true }).click();
  await dialog.getByLabel("Reported quantity").fill("0");
  await dialog
    .getByLabel("Report time (local time)")
    .fill(await reportTime(page, 0));
  await save.click();
  const check = dialog.getByRole("button", {
    name: "Check saved report",
    exact: true,
  });
  await expect(check).toBeVisible();
  await page.unroute(`**${path}`);
  await check.click();
  await expect(
    row.getByText("Reported quantity 0 piece", { exact: true }),
  ).toBeVisible();
  await expect(row.getByText("Fresh", { exact: true })).toBeVisible();
  await expect(row.getByText("No report", { exact: true })).toHaveCount(0);
  expect(committed?.rows).toMatchObject([
    { sourceId: source.id, status: "recorded" },
  ]);
  const replay = await page.request.post(path, {
    headers: { origin },
    data: attempt,
  });
  expect(replay.status()).toBe(200);
  expect(await replay.json()).toEqual(committed);
  expect(await physicalStock()).toEqual(baseline);

  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await row.scrollIntoViewIfNeeded();
    await expect(
      row.getByText("Reported quantity 0 piece", { exact: true }),
    ).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width === 1440 || width === 390) {
      await page.screenshot({
        path: testInfo.outputPath(`supplier-stock-fresh-${width}.png`),
      });
    }
  }
});
